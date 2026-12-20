import crypto from "crypto";
import { NextFunction, Request, Response } from "express";
import multer from "multer";
import { sendApiError } from "./auth";

export const MAX_RECEIPT_FILE_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB
export const MIN_RECEIPT_FILE_SIZE_BYTES = 100;

export type SupportedReceiptMimeType = "image/jpeg" | "image/png" | "image/webp";

const ALLOWED_DECLARED_MIMES = new Set<string>([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export interface ValidatedReceiptImage {
  mimeType: SupportedReceiptMimeType;
  sizeBytes: number;
  sha256: string;
}

export class ReceiptImageValidationError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "ReceiptImageValidationError";
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RECEIPT_FILE_SIZE_BYTES,
    files: 1,
    fields: 10,
  },
});

/**
 * Factory for single-image multipart upload middleware (reused for receipts & payment proofs).
 */
export function createImageUploadMiddleware(fieldName: string, label = "image") {
  return (req: Request, res: Response, next: NextFunction): void => {
    upload.single(fieldName)(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }

      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          sendApiError(
            res,
            413,
            "IMAGE_TOO_LARGE",
            `Uploaded ${label} exceeds the maximum allowed size of ${MAX_RECEIPT_FILE_SIZE_BYTES / (1024 * 1024)} MB.`,
            { canRetry: true, canUseManualEntry: true }
          );
          return;
        }

        if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT") {
          sendApiError(
            res,
            400,
            "INVALID_UPLOAD_FIELD",
            `Please upload a single ${label} using the '${fieldName}' form field.`,
            { canRetry: true, canUseManualEntry: true }
          );
          return;
        }
      }

      sendApiError(
        res,
        400,
        "UPLOAD_FAILED",
        "Could not process the uploaded file. Please try again.",
        { canRetry: true, canUseManualEntry: true }
      );
    });
  };
}

/**
 * Express middleware that parses a single multipart receipt image upload into memory.
 */
export const uploadReceiptMiddleware = createImageUploadMiddleware("receipt", "receipt image");
export const uploadPaymentProofMiddleware = createImageUploadMiddleware("proof", "payment proof image");

function detectImageSignature(buffer: Buffer): SupportedReceiptMimeType | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }

  return null;
}

function isStructurallyValidImage(
  buffer: Buffer,
  mimeType: SupportedReceiptMimeType
): boolean {
  if (buffer.length < MIN_RECEIPT_FILE_SIZE_BYTES) {
    return false;
  }

  if (mimeType === "image/png") {
    // Must contain IHDR chunk right after 8-byte signature and an IEND chunk
    const hasIhdr = buffer.subarray(12, 16).toString("ascii") === "IHDR";
    const hasIend = buffer.includes(Buffer.from("IEND", "ascii"));
    return hasIhdr && hasIend;
  }

  if (mimeType === "image/jpeg") {
    // Must end with EOI marker (FF D9), allowing trailing padding bytes
    const tail = buffer.subarray(Math.max(0, buffer.length - 64));
    for (let i = tail.length - 2; i >= 0; i--) {
      if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
    }
    return false;
  }

  if (mimeType === "image/webp") {
    // RIFF chunk size (bytes 4..7, little-endian) should be sane relative to buffer length
    const riffSize = buffer.readUInt32LE(4);
    return riffSize >= 12 && riffSize + 8 <= buffer.length + 16;
  }

  return false;
}

/**
 * Validates file existence, size, declared MIME type, magic bytes, and structural integrity.
 */
export function validateReceiptImage(
  file: Express.Multer.File | undefined
): ValidatedReceiptImage {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new ReceiptImageValidationError(
      400,
      "MISSING_IMAGE",
      "No receipt image was uploaded. Please select a JPEG, PNG, or WebP image."
    );
  }

  if (file.buffer.length > MAX_RECEIPT_FILE_SIZE_BYTES) {
    throw new ReceiptImageValidationError(
      413,
      "IMAGE_TOO_LARGE",
      `Receipt image exceeds the maximum allowed size of ${MAX_RECEIPT_FILE_SIZE_BYTES / (1024 * 1024)} MB.`
    );
  }

  const declared = (file.mimetype || "").toLowerCase();
  const detectedMime = detectImageSignature(file.buffer);

  if (!detectedMime) {
    if (!ALLOWED_DECLARED_MIMES.has(declared)) {
      throw new ReceiptImageValidationError(
        415,
        "UNSUPPORTED_FILE_TYPE",
        "Unsupported file format. Please upload a JPEG, JPG, PNG, or WebP receipt image."
      );
    }
    throw new ReceiptImageValidationError(
      400,
      "CORRUPTED_IMAGE",
      "The uploaded image appears corrupted or unreadable. Please retake or re-upload the receipt."
    );
  }

  if (!isStructurallyValidImage(file.buffer, detectedMime)) {
    throw new ReceiptImageValidationError(
      400,
      "CORRUPTED_IMAGE",
      "The uploaded image appears corrupted or incomplete. Please upload a valid receipt photo."
    );
  }

  const sha256 = crypto.createHash("sha256").update(file.buffer).digest("hex");

  return {
    mimeType: detectedMime,
    sizeBytes: file.buffer.length,
    sha256,
  };
}

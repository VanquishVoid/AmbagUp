import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { splitExpense } from "./splits";

export function correctionParams(id: string, user: string, body: unknown) {
  if (!body || typeof body !== "object") return null;
  const { roomId, title, totalAmount, date, revision, members, splitMode, shares, paidBy } = body as Record<
    string,
    unknown
  >;
  if (
    typeof roomId !== "string" ||
    !roomId ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 160 ||
    typeof date !== "string" ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    !Number.isFinite(Date.parse(date)) ||
    new Date(date).toISOString().slice(0, 10) !== date ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision > 2147483646 ||
    paidBy !== undefined ||
    !Array.isArray(members) ||
    !members.length ||
    members.some((m) => typeof m !== "string") ||
    new Set(members).size !== members.length ||
    typeof totalAmount !== "number"
  )
    return null;
  const split = splitExpense(members, totalAmount, splitMode, shares);
  if (!split) return null;
  return {
    p_bill: id,
    p_user: user,
    p_room: roomId,
    p_change: { title: title.trim(), date, total: totalAmount, revision, ...split },
  };
}

export function correctionFailure(data: { error?: string } | null) {
  if (!data)
    return { status: 403, code: "FORBIDDEN", message: "Only the original payer can correct this bill." };
  if (data.error)
    return {
      status: 409,
      code: "CORRECTION_CONFLICT",
      message:
        data.error === "locked"
          ? "This bill has a pending or approved repayment. Its shares cannot change."
          : "The bill or membership changed. Reopen the group before editing.",
    };
  return null;
}

export function paymentView<T extends { userId: string | null; recipientUserId?: string | null }>(payment: T, user: string, role?: string) {
  if (payment.userId === user || payment.recipientUserId === user || role === "owner" || role === "treasurer") return payment;
  return {
    ...payment,
    hasProof: false,
    referenceNumber: null,
    paymentMethod: null,
    payerName: null,
    recipientName: null,
    transactionDate: null,
    transactionTime: null,
    rejectionReason: null,
  };
}

// Browser canvas produces a baseline JPEG. Strip metadata segments and oversized dimensions.
export function proofMetadata(image: unknown): { privateImage?: string } | null {
  if (image == null) return {};
  if (
    typeof image !== "string" ||
    image.length > 90000 ||
    !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)
  )
    return null;
  const data = Buffer.from(image.slice(23), "base64");
  if (data.length < 100 || data.readUInt16BE(data.length - 2) !== 0xffd9) return null;
  const parts = [data.subarray(0, 2)];
  let frame = false,
    quant = false,
    huffman = false;
  for (let i = 2; i + 4 < data.length;) {
    const marker = data.readUInt16BE(i),
      len = data.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len >= data.length) return null;
    if (marker === 0xffda) {
      const start = i + len + 2;
      if (!frame || !quant || !huffman || len < 8 || start >= data.length - 2) return null;
      // Only one baseline scan. Disallow trailing data, embedded files and extra frames.
      for (let j = start; j < data.length - 2; j++) {
        if (data[j] !== 0xff) continue;
        const next = data[++j];
        if (next !== 0 && (next < 0xd0 || next > 0xd7)) return null;
      }
      parts.push(data.subarray(i));
      return { privateImage: "data:image/jpeg;base64," + Buffer.concat(parts).toString("base64") };
    }
    if (
      marker >= 0xffe0 &&
      marker <= 0xffef &&
      !(marker === 0xffe0 && len === 16 && data.toString("ascii", i + 4, i + 9) === "JFIF\0")
    ) {
      i += len + 2;
      continue;
    }
    if (marker === 0xffdb) quant = true;
    if (marker === 0xffc4) huffman = true;
    parts.push(data.subarray(i, i + len + 2));
    if (marker === 0xffc0) {
      if (frame || len < 11) return null;
      const height = data.readUInt16BE(i + 5),
        width = data.readUInt16BE(i + 7);
      if (!height || !width || Math.max(width, height) > 1600) return null;
      frame = true;
    } else if (![0xffe0, 0xffdb, 0xffc4, 0xffdd].includes(marker)) return null;
    i += 2 + len;
  }
  return null;
}

export function proofFingerprint(image: string | undefined) {
  return image ? createHash("sha256").update(image).digest("hex") : null;
}

"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  Edit3,
  Loader2,
  Plus,
  RotateCcw,
  ScanLine,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  EXPENSE_CATEGORIES,
  ExpenseCategory,
  TRAVEL_CURRENCIES,
  convertToPhp,
  inferExpenseCategory,
} from "@/lib/expenseMeta";
import "./receipt-scan.css";

const MAX_FILE_SIZE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

export interface ScannedItem {
  id: string;
  name: string;
  quantity: string;
  unitPrice: string;
  subtotal: string;
  uncertain: boolean;
  editing?: boolean;
}

export interface ConfirmedExpensePayload {
  splitMode?: string;
  shares?: Record<string,number> | {member:string;amount:number|null}[];
  roomId: string;
  title: string;
  totalAmount: number;
  date: string;
  currency: string;
  category?: ExpenseCategory;
  dueDate?: string | null;
  receiptNumber: string | null;
  items: Array<{
    name: string;
    quantity: number | null;
    unitPrice: number | null;
    subtotal: number | null;
  }>;
}

interface BackendScanResponse {
  success: boolean;
  data?: {
    merchant: string | null;
    date: string | null;
    time: string | null;
    receiptNumber: string | null;
    currency: string | null;
    items: Array<{
      name: string;
      quantity: number | null;
      unitPrice: number | null;
      subtotal: number | null;
      uncertain?: boolean;
    }>;
    subtotal: number | null;
    tax: number | null;
    serviceCharge: number | null;
    discount: number | null;
    additionalFees: number | null;
    total: number | null;
    confidence: "high" | "medium" | "low";
    uncertainFields: string[];
    warnings: string[];
    calculated?: {
      itemsSubtotalSum: number | null;
      expectedTotal: number | null;
      subtotalMatchesItems: boolean | null;
      totalMatchesComponents: boolean | null;
    };
    possibleDuplicate: boolean;
  };
  error?: {
    code: string;
    message: string;
    canRetry?: boolean;
    canUseManualEntry?: boolean;
  };
}

interface ReceiptScanModalProps {
  correction?:{title:string;date:string;amount:number;edit?:{shares:Record<string,number>}};
  members?: {id:string;name:string}[];
  isOpen: boolean;
  initialMode: "scan" | "manual";
  roomId: string;
  roomName: string;
  demo?: boolean;
  onClose: () => void;
  onConfirmExpense: (payload: ConfirmedExpensePayload) => Promise<void>;
}

type Step = "upload" | "scanning" | "review";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toInputMoney(val: number | null | undefined): string {
  return typeof val === "number" && Number.isFinite(val) ? String(val) : "";
}

function parseOptionalNumber(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 ? Math.round((n + Number.EPSILON) * 100) / 100 : null;
}

export default function ReceiptScanModal({
  isOpen,
  initialMode,
  roomId,
  roomName,
  members = [],correction,
  demo = false,
  onClose,
  onConfirmExpense,
}: ReceiptScanModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [step, setStep] = useState<Step>(initialMode === "manual" ? "review" : "upload");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const [errorMsg, setErrorMsg] = useState("");
  const [canManualFallback, setCanManualFallback] = useState(true);
  const [splitMode,setSplitMode] = useState("equal");
  const [portions,setPortions] = useState<Record<string,string>>({});
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState<ExpenseCategory>("Other");
  const [dueDate, setDueDate] = useState("");

  // Review / editable expense fields
  const [merchant, setMerchant] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState("");
  const [receiptNumber, setReceiptNumber] = useState("");
  const [currency, setCurrency] = useState("PHP");
  const [items, setItems] = useState<ScannedItem[]>([]);
  const [subtotal, setSubtotal] = useState("");
  const [tax, setTax] = useState("");
  const [serviceCharge, setServiceCharge] = useState("");
  const [discount, setDiscount] = useState("");
  const [additionalFees, setAdditionalFees] = useState("");
  const [total, setTotal] = useState("");

  // AI extraction metadata
  const [confidence, setConfidence] = useState<"high" | "medium" | "low" | null>(null);
  const [uncertainFields, setUncertainFields] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [possibleDuplicate, setPossibleDuplicate] = useState(false);
  const [calculatedTotal, setCalculatedTotal] = useState<number | null>(null);
  const [totalMismatch, setTotalMismatch] = useState(false);

  function resetAll(mode: "scan" | "manual") {
    abortRef.current?.abort();
    setStep(mode === "manual" ? "review" : "upload");
    setFile(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setDragging(false);
    setErrorMsg("");
    setCanManualFallback(true);
    setSaving(false);

    setSplitMode("equal");
    setPortions({});
    setMerchant("");
    setDate(new Date().toISOString().slice(0, 10));
    setTime("");
    setReceiptNumber("");
    setCurrency("PHP");
    setItems([]);
    setSubtotal("");
    setTax("");
    setServiceCharge("");
    setDiscount("");
    setAdditionalFees("");
    setTotal("");
    setConfidence(null);
    setUncertainFields([]);
    setWarnings([]);
    setPossibleDuplicate(false);
    setCalculatedTotal(null);
    setTotalMismatch(false);
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      resetAll(initialMode);
      if(correction?.edit){
        setMerchant(correction.title);
        setDate(correction.date.slice(0,10));
        setTotal(correction.amount.toFixed(2));
        setSplitMode("exact");
        setPortions(Object.fromEntries(Object.entries(correction.edit.shares).map(([id,share])=>[id,String(share)])));
      }
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialMode, roomId]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function handleSelectedFile(selected: File | null | undefined) {
    if (!selected) return;
    setErrorMsg("");

    const mime = selected.type.toLowerCase();
    const extValid = /\.(jpe?g|png|webp)$/i.test(selected.name);
    if (!ALLOWED_MIME_TYPES.has(mime) && !extValid) {
      setErrorMsg("Unsupported file format. Please upload a JPG, JPEG, PNG, or WebP receipt image.");
      return;
    }

    if (selected.size > MAX_FILE_SIZE_BYTES) {
      setErrorMsg("This image exceeds the 8 MB upload limit. Please compress or retake the photo.");
      return;
    }

    if (selected.size === 0) {
      setErrorMsg("The selected file is empty. Please choose another receipt image.");
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
    if (step === "review") {
      setStep("upload");
    }
  }

  function removeFile() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setErrorMsg("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  }

  async function startScan() {
    if (step === "scanning") return;
    if (!file) {
      setErrorMsg("Please select or drop a receipt image before scanning.");
      return;
    }

    if (demo) {
      setErrorMsg("AI receipt scanning requires signing in to a real group room. You can continue with manual entry in sample mode.");
      setCanManualFallback(true);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setErrorMsg("Your session expired. Please sign in again to scan receipts.");
      setCanManualFallback(false);
      return;
    }

    setStep("scanning");
    setErrorMsg("");

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const formData = new FormData();
      formData.append("receipt", file);
      formData.append("roomId", roomId);

      const response = await fetch("/api/ai/scan-receipt", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => null)) as BackendScanResponse | null;

      if (!response.ok || !payload?.success || !payload.data) {
        const msg =
          payload?.error?.message ||
          "Could not extract receipt details right now. Please try again or enter the expense manually.";
        setErrorMsg(msg);
        setCanManualFallback(payload?.error?.canUseManualEntry !== false);
        setStep("upload"); // Preserve uploaded image so user can retry or replace
        return;
      }

      const d = payload.data;
      setMerchant(d.merchant ?? "");
      setDate(d.date ?? new Date().toISOString().slice(0, 10));
      setTime(d.time ?? "");
      setReceiptNumber(d.receiptNumber ?? "");
      setCurrency(d.currency ?? "");
      setSubtotal(toInputMoney(d.subtotal));
      setTax(toInputMoney(d.tax));
      setServiceCharge(toInputMoney(d.serviceCharge));
      setDiscount(toInputMoney(d.discount));
      setAdditionalFees(toInputMoney(d.additionalFees));
      setTotal(toInputMoney(d.total));
      setConfidence(d.confidence);
      setUncertainFields(d.uncertainFields ?? []);
      setWarnings(d.warnings ?? []);
      setPossibleDuplicate(Boolean(d.possibleDuplicate));
      setCalculatedTotal(d.calculated?.expectedTotal ?? null);
      setTotalMismatch(d.calculated?.totalMatchesComponents === false);
      setItems(
        (d.items ?? []).map((item, idx) => ({
          id: `${Date.now()}-${idx}`,
          name: item.name,
          quantity: item.quantity !== null ? String(item.quantity) : "",
          unitPrice: toInputMoney(item.unitPrice),
          subtotal: toInputMoney(item.subtotal),
          uncertain: Boolean(item.uncertain),
          editing: false,
        }))
      );
      setStep("review");
    } catch (err) {
      if (controller.signal.aborted) return;
      setErrorMsg(
        err instanceof TypeError
          ? "Network connection failed while reaching AmbagUp. Check your connection and retry, or continue manually."
          : "Receipt scanning failed unexpectedly. You can retry or continue with manual entry."
      );
      setCanManualFallback(true);
      setStep("upload");
    }
  }

  function addManualItem() {
    setItems((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: "",
        quantity: "1",
        unitPrice: "",
        subtotal: "",
        uncertain: false,
        editing: true,
      },
    ]);
  }

  function updateItem(id: string, patch: Partial<ScannedItem>) {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = { ...item, ...patch };
        if (patch.quantity !== undefined || patch.unitPrice !== undefined) {
          const q = parseOptionalNumber(next.quantity);
          const u = parseOptionalNumber(next.unitPrice);
          if (q !== null && u !== null) {
            next.subtotal = String(Math.round((q * u + Number.EPSILON) * 100) / 100);
          }
        }
        return next;
      })
    );
  }

  function deleteItem(id: string) {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }

  function isFieldUncertain(field: string): boolean {
    return uncertainFields.includes(field);
  }

  async function handleConfirm() {
    if (saving) return;
    setErrorMsg("");

    const cleanTitle = merchant.trim();
    const rawNumericTotal = parseOptionalNumber(total);

    if (!cleanTitle) {
      setErrorMsg("Please enter a merchant or expense title before confirming.");
      return;
    }
    if (rawNumericTotal === null || rawNumericTotal <= 0) {
      setErrorMsg("Please enter a valid final total greater than 0 before confirming.");
      return;
    }

    const activeCurrency = (currency.trim() || "PHP").toUpperCase();
    const numericTotal =
      activeCurrency === "PHP"
        ? rawNumericTotal
        : convertToPhp(rawNumericTotal, activeCurrency);
    const currObj = TRAVEL_CURRENCIES.find((c) => c.code === activeCurrency);
    const finalTitle =
      activeCurrency === "PHP"
        ? cleanTitle
        : cleanTitle.includes(activeCurrency)
        ? cleanTitle
        : `${cleanTitle} (${currObj?.symbol ?? ""}${rawNumericTotal.toLocaleString()} ${activeCurrency})`;
    const resolvedCategory =
      category === "Other" ? inferExpenseCategory(finalTitle) : category;
    const entries = items.filter(item=>item.name.trim());
    const shares = splitMode==="equal" ? undefined : splitMode==="itemized"
      ? entries.map(item=>({ member:portions[item.id],amount:parseOptionalNumber(item.subtotal) }))
      : Object.fromEntries(members.map(m=>[m.id,Number(portions[m.id]||0)]));
    if (splitMode==="itemized" && (!entries.length || entries.some(i=>!portions[i.id])))
      return setErrorMsg("Assign every line item to a member.");
    setSaving(true);
    try {
      await onConfirmExpense({
        splitMode, shares,
        roomId,
        title: finalTitle,
        totalAmount: numericTotal,
        date: date || new Date().toISOString().slice(0, 10),
        currency: "PHP",
        category: resolvedCategory,
        dueDate: dueDate.trim() || null,
        receiptNumber: receiptNumber.trim() || null,
        items: items
          .filter((i) => i.name.trim().length > 0)
          .map((i) => ({
            name: i.name.trim(),
            quantity: parseOptionalNumber(i.quantity),
            unitPrice: parseOptionalNumber(i.unitPrice),
            subtotal: parseOptionalNumber(i.subtotal),
          })),
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not save the expense. Please try again."
      );
    } finally {
      setSaving(false);
    }
  }

  const alertRef=useRef<HTMLSpanElement>(null);
  useEffect(()=>{if(errorMsg)alertRef.current?.focus()},[errorMsg]);
  if (!isOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      className="rscan-dialog"
      aria-labelledby="rscan-title"
      onCancel={(e) => {
        if (step === "scanning" || saving) e.preventDefault();
        else onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current && step !== "scanning" && !saving) onClose();
      }}
    >
      <div className="rscan-head">
        <div>
          <small>{roomName} · {step === "review" ? "Review & Confirm" : "Gemini AI Scanner"}</small>
          <h2 id="rscan-title">
            {step === "upload" && "Scan Receipt"}
            {step === "scanning" && "Scanning Receipt"}
            {step === "review" && (correction?"Correct expense":confidence ? "Review Extracted Expense" : "Add Expense")}
          </h2>
        </div>
        <button
          type="button"
          className="rscan-close"
          aria-label="Close"
          disabled={step === "scanning" || saving}
          onClick={onClose}
        >
          <X />
        </button>
      </div>

      {/* Hidden inputs for Browse and Mobile Camera */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => handleSelectedFile(e.target.files?.[0])}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => handleSelectedFile(e.target.files?.[0])}
      />

      <div className="rscan-body">
        {errorMsg && (
          <div className="rscan-alert rscan-alert-error" role="alert">
            <div className="rscan-alert-head">
              <AlertTriangle size={18} />
              <span tabIndex={-1} role="alert" ref={alertRef}>{errorMsg}</span>
            </div>
            {step === "upload" && canManualFallback && (
              <div className="rscan-alert-actions">
                {file && (
                  <button type="button" className="rscan-btn-secondary" onClick={startScan}>
                    <RotateCcw size={15} /> Retry scan
                  </button>
                )}
                <button
                  type="button"
                  className="rscan-btn-secondary"
                  onClick={() => {
                    setErrorMsg("");
                    setStep("review");
                  }}
                >
                  Continue with manual entry
                </button>
              </div>
            )}
          </div>
        )}

        {/* STEP 1: UPLOAD */}
        {step === "upload" && (
          <>
            {!file ? (
              <div
                className={`rscan-dropzone ${dragging ? "dragging" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleSelectedFile(e.dataTransfer.files?.[0]);
                }}
              >
                <div className="rscan-drop-icon">
                  <Upload size={22} />
                </div>
                <div className="rscan-drop-title">Drop a receipt photo here</div>
                <div className="rscan-drop-meta">
                  Supports JPG, JPEG, PNG, WebP · Maximum 8 MB
                </div>
                <div className="rscan-drop-actions">
                  <button
                    type="button"
                    className="rscan-btn-primary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={16} /> Browse Files
                  </button>
                  <button
                    type="button"
                    className="rscan-btn-secondary"
                    onClick={() => cameraInputRef.current?.click()}
                  >
                    <Camera size={16} /> Take Photo
                  </button>
                </div>
              </div>
            ) : (
              <div className="rscan-preview-card">
                <div className="rscan-preview-img-wrap">
                  {previewUrl && <img src={previewUrl} alt="Uploaded receipt preview" />}
                </div>
                <div className="rscan-preview-bar">
                  <div className="rscan-preview-info">
                    <strong>{file.name}</strong>
                    <small>{formatFileSize(file.size)} · Ready to scan</small>
                  </div>
                  <div className="rscan-preview-actions">
                    <button
                      type="button"
                      className="rscan-btn-secondary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      Replace Image
                    </button>
                    <button
                      type="button"
                      className="rscan-btn-ghost"
                      onClick={removeFile}
                    >
                      <Trash2 size={15} /> Remove
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* STEP 2: SCANNING */}
        {step === "scanning" && (
          <div className="rscan-scanning-box" role="status" aria-live="polite">
            <Loader2 size={28} className="rscan-spin" />
            <div className="rscan-drop-title">Analyzing receipt with Gemini AI…</div>
            <div className="rscan-drop-meta">
              Extracting merchant details, line items, and totals. Please wait.
            </div>
            <div className="rscan-progress-track">
              <div className="rscan-progress-bar" />
            </div>
          </div>
        )}

        {/* STEP 3: REVIEW & EDIT */}
        {step === "review" && (
          <>
            {previewUrl && (
              <div className="rscan-thumb-strip">
                <img src={previewUrl} alt="Receipt thumbnail" />
                <div className="rscan-preview-info">
                  <strong>{file?.name || "Uploaded receipt"}</strong>
                  <small>Review extracted values carefully before confirming</small>
                </div>
                <div className="rscan-preview-actions">
                  <button
                    type="button"
                    className="rscan-btn-secondary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Replace Image
                  </button>
                </div>
              </div>
            )}

            {(confidence || possibleDuplicate) && (
              <div className="rscan-meta-row">
                <div className="rscan-badge-group">
                  {confidence && (
                    <span className={`rscan-badge ${confidence}`}>
                      {confidence} confidence
                    </span>
                  )}
                  {possibleDuplicate && (
                    <span className="rscan-badge low">Possible duplicate</span>
                  )}
                </div>
                {uncertainFields.length > 0 && (
                  <small>{uncertainFields.length} field(s) need attention</small>
                )}
              </div>
            )}

            {warnings.length > 0 && (
              <div className="rscan-alert rscan-alert-warn" role="status">
                <div className="rscan-alert-head">
                  <AlertTriangle size={17} />
                  <span>Please review before confirming</span>
                </div>
                <ul>
                  {warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Receipt Details */}
            <section className="rscan-section">
              <div className="rscan-section-head">
                <h3>Receipt Details</h3>
              </div>
              <div className="rscan-grid">
                <div className="rscan-field full">
                  <span className="rscan-field-label">
                    Merchant / Expense Title *
                    {isFieldUncertain("merchant") && (
                      <span className="rscan-uncertain-tag">Check</span>
                    )}
                  </span>
                  <input
                    className={`rscan-input ${isFieldUncertain("merchant") ? "uncertain" : ""}`}
                    placeholder="e.g. Jollibee Tagaytay"
                    value={merchant}
                    onChange={(e) => setMerchant(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">
                    Date
                    {isFieldUncertain("date") && (
                      <span className="rscan-uncertain-tag">Check</span>
                    )}
                  </span>
                  <input
                    type="date"
                    className={`rscan-input ${isFieldUncertain("date") ? "uncertain" : ""}`}
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">
                    Time
                    {isFieldUncertain("time") && (
                      <span className="rscan-uncertain-tag">Check</span>
                    )}
                  </span>
                  <input
                    className={`rscan-input ${isFieldUncertain("time") ? "uncertain" : ""}`}
                    placeholder="HH:MM"
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">Receipt Reference</span>
                  <input
                    className="rscan-input"
                    placeholder="OR / Invoice #"
                    value={receiptNumber}
                    onChange={(e) => setReceiptNumber(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">
                    Currency
                    {isFieldUncertain("currency") && (
                      <span className="rscan-uncertain-tag">Check</span>
                    )}
                  </span>
                  <input
                    className={`rscan-input ${isFieldUncertain("currency") ? "uncertain" : ""}`}
                    placeholder="PHP"
                    maxLength={5}
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  />
                </div>
              </div>
            </section>

            {/* Purchased Items */}
            <section className="rscan-section">
              <div className="rscan-section-head">
                <h3>Purchased Items ({items.length})</h3>
                <button
                  type="button"
                  className="rscan-btn-secondary"
                  onClick={addManualItem}
                >
                  <Plus size={15} /> Add Item
                </button>
              </div>
              {items.length === 0 ? (
                <small>No line items listed. You can add items manually or confirm using the total below.</small>
              ) : (
                <div className="rscan-items">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className={`rscan-item-row ${item.uncertain ? "uncertain" : ""}`}
                    >
                      {item.editing ? (
                        <>
                          <div className="rscan-item-edit-grid">
                            <div className="rscan-field">
                              <span className="rscan-field-label">Item name</span>
                              <input
                                className="rscan-input"
                                placeholder="Item name"
                                value={item.name}
                                onChange={(e) => updateItem(item.id, { name: e.target.value })}
                              />
                            </div>
                            <div className="rscan-field">
                              <span className="rscan-field-label">Qty</span>
                              <input
                                type="number"
                                min="0"
                                step="any"
                                className="rscan-input"
                                value={item.quantity}
                                onChange={(e) => updateItem(item.id, { quantity: e.target.value })}
                              />
                            </div>
                            <div className="rscan-field">
                              <span className="rscan-field-label">Unit price</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="rscan-input"
                                value={item.unitPrice}
                                onChange={(e) => updateItem(item.id, { unitPrice: e.target.value })}
                              />
                            </div>
                            <div className="rscan-field">
                              <span className="rscan-field-label">Subtotal</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                className="rscan-input"
                                value={item.subtotal}
                                onChange={(e) => updateItem(item.id, { subtotal: e.target.value })}
                              />
                            </div>
                          </div>
                          <div className="rscan-item-btns">
                            <button
                              type="button"
                              className="rscan-btn-secondary"
                              onClick={() => updateItem(item.id, { editing: false, uncertain: false })}
                            >
                              <Check size={14} /> Done
                            </button>
                            <button
                              type="button"
                              className="rscan-btn-ghost"
                              onClick={() => deleteItem(item.id)}
                            >
                              <Trash2 size={14} /> Delete
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="rscan-item-view">
                          <div className="rscan-item-main">
                            <div className="rscan-item-name">
                              {item.name || "(Unnamed item)"}{" "}
                              {item.uncertain && (
                                <span className="rscan-uncertain-tag">Check</span>
                              )}
                            </div>
                            <div className="rscan-item-sub">
                              Qty: {item.quantity || "—"} · Unit: {item.unitPrice || "—"}
                            </div>
                          </div>
                          <div className="rscan-item-price">
                            {item.subtotal ? `${currency || "PHP"} ${item.subtotal}` : "—"}
                          </div>
                          <div className="rscan-item-btns">
                            <button
                              type="button"
                              className="rscan-icon-btn"
                              aria-label="Edit item"
                              onClick={() => updateItem(item.id, { editing: true })}
                            >
                              <Edit3 size={14} />
                            </button>
                            <button
                              type="button"
                              className="rscan-icon-btn"
                              aria-label="Delete item"
                              onClick={() => deleteItem(item.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Expense Summary */}
            <section className="rscan-section">
              <div className="rscan-section-head">
                <h3>Expense Summary</h3>
              </div>
              <div className="rscan-grid-3">
                <div className="rscan-field">
                  <span className="rscan-field-label">
                    Subtotal
                    {isFieldUncertain("subtotal") && (
                      <span className="rscan-uncertain-tag">Check</span>
                    )}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className={`rscan-input ${isFieldUncertain("subtotal") ? "uncertain" : ""}`}
                    placeholder="0.00"
                    value={subtotal}
                    onChange={(e) => setSubtotal(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">Tax</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="rscan-input"
                    placeholder="0.00"
                    value={tax}
                    onChange={(e) => setTax(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">Service Charge</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="rscan-input"
                    placeholder="0.00"
                    value={serviceCharge}
                    onChange={(e) => setServiceCharge(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">Discount</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="rscan-input"
                    placeholder="0.00"
                    value={discount}
                    onChange={(e) => setDiscount(e.target.value)}
                  />
                </div>
                <div className="rscan-field">
                  <span className="rscan-field-label">Additional Fees</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="rscan-input"
                    placeholder="0.00"
                    value={additionalFees}
                    onChange={(e) => setAdditionalFees(e.target.value)}
                  />
                </div>
              </div>

              {!!members.length && <div className="rscan-field">
                {correction&&<p>Saved shares are shown as exact amounts. Check each share or choose a new split. Pending or approved repayments lock this bill.</p>}
                <label>Split bill
                  <select className="rscan-input" value={splitMode} onChange={e=>{setSplitMode(e.target.value);setPortions({});}}>
                    <option value="equal">Equally · {members.length} members</option>
                    <option value="exact">Exact amounts in PHP</option>
                    <option value="percentage">Percentage</option>
                    <option value="itemized">By receipt item</option>
                  </select>
                </label>
                {splitMode==="itemized" ? <>
                  <small>Assign each item once. Subtotals must match the final total. Use exact amounts for shared fees.</small>
                  {items.filter(i=>i.name.trim()).map(i=><label key={i.id}>{i.name} · ₱{i.subtotal}
                    <select className="rscan-input" value={portions[i.id]||""} onChange={e=>setPortions({...portions,[i.id]:e.target.value})}>
                      <option value="">Choose member</option>
                      {members.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                  </label>)}
                </> : splitMode!=="equal" && <>
                  <small>{splitMode==="percentage"?"Shares must total 100%.":"Shares must match the final total."}</small>
                  {members.map(m=><label key={m.id}>{m.name} · {splitMode==="percentage"?"%":"PHP"}
                    <input className="rscan-input" type="number" min="0" step="0.01" placeholder="0" value={portions[m.id]||""}
                      onChange={e=>setPortions({...portions,[m.id]:e.target.value})}/>
                  </label>)}
                </>}
              </div>}
              {/* Category, Optional Due Date & Multi-Currency Travel Converter */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 12 }}>
                <label className="rscan-field">
                  <span className="rscan-field-label">Category</span>
                  <select
                    className="rscan-input"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="rscan-field">
                  <span className="rscan-field-label">Currency (Auto -&gt; PHP)</span>
                  <select
                    className="rscan-input"
                    value={(currency || "PHP").toUpperCase()}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {TRAVEL_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>{c.code} ({c.symbol})</option>
                    ))}
                  </select>
                </label>
                <label className="rscan-field">
                  <span className="rscan-field-label">Payment Due Date (Optional)</span>
                  <input
                    type="date"
                    className="rscan-input"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </label>
              </div>
              {(currency || "PHP").toUpperCase() !== "PHP" && parseOptionalNumber(total) !== null && (
                <div className="rscan-calc-hint" style={{ marginBottom: 10, fontWeight: 600 }}>
                  Travel conversion: {(currency || "PHP").toUpperCase()} {Number(total).toLocaleString()} -&gt; ₱{convertToPhp(Number(total), (currency || "PHP").toUpperCase()).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} PHP (saved in PHP)
                </div>
              )}
              <div className="rscan-total-row">
                <div>
                  <div className="rscan-field-label">
                    Final Total ({currency || "PHP"}) *
                    {isFieldUncertain("total") && (
                      <span className="rscan-uncertain-tag">Check</span>
                    )}
                  </div>
                  {totalMismatch && calculatedTotal !== null && (
                    <div className="rscan-calc-hint">
                      Calculated estimate from components: {calculatedTotal.toFixed(2)}
                    </div>
                  )}
                </div>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  aria-label="Final Total"
                  className={`rscan-input ${isFieldUncertain("total") ? "uncertain" : ""}`}
                  placeholder="0.00"
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                />
              </div>
            </section>
          </>
        )}
      </div>

      {/* Footer */}
      <div className="rscan-foot">
        {step === "upload" && (
          <>
            <button
              type="button"
              className="rscan-btn-ghost"
              onClick={() => {
                setErrorMsg("");
                setStep("review");
              }}
            >
              Enter manually instead
            </button>
            <div className="rscan-foot-right">
              <button type="button" className="rscan-btn-secondary" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="rscan-btn-primary"
                disabled={!file}
                onClick={startScan}
              >
                <ScanLine size={16} /> Scan Receipt
              </button>
            </div>
          </>
        )}

        {step === "scanning" && (
          <div className="rscan-foot-right">
            <button
              type="button"
              className="rscan-btn-secondary"
              onClick={() => {
                abortRef.current?.abort();
                setStep("upload");
              }}
            >
              Cancel Scan
            </button>
          </div>
        )}

        {step === "review" && (
          <>
            {file ? (
              <button
                type="button"
                className="rscan-btn-secondary"
                disabled={saving}
                onClick={startScan}
              >
                <RotateCcw size={15} /> Rescan Receipt
              </button>
            ) : (
              <button
                type="button"
                className="rscan-btn-ghost"
                disabled={saving}
                onClick={() => setStep("upload")}
              >
                <ScanLine size={15} /> Scan a receipt instead
              </button>
            )}
            <div className="rscan-foot-right">
              <button
                type="button"
                className="rscan-btn-secondary"
                disabled={saving}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rscan-btn-primary"
                disabled={saving}
                onClick={handleConfirm}
              >
                {saving ? (
                  <>
                    <Loader2 size={15} className="rscan-spin" /> Saving…
                  </>
                ) : (
                  <>
                    <Check size={16} /> {correction?"Save correction":"Confirm Expense"}
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

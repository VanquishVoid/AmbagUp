"use client";

import {PrivateProof,prepareProof} from "./PrivateProof";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import "./receipt-scan.css";
import "./group-ai.css";

interface PaymentItem {
  expenseId?:string|null;
  hasProof?:boolean;
  id: string;
  userId: string | null;
  submittedByName: string;
  amount: number;
  referenceNumber: string | null;
  paymentMethod: string | null;
  payerName: string | null;
  recipientName: string | null;
  transactionDate: string | null;
  transactionTime: string | null;
  status: "pending" | "verified" | "rejected";
  statusLabel: "Pending Review" | "Approved" | "Rejected";
  verifiedByName: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

interface RepaymentsPanelProps {
  initialExpenseId?:string;
  expenses: Array<{ id?: string; title: string; mine?: boolean; date: string }>;
  roomId: string;
  demo?: boolean;
  onRepaymentUpdated: () => Promise<void>;
}

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

export default function RepaymentsPanel({
  initialExpenseId="",
  expenses,
  roomId,
  demo = false,
  onRepaymentUpdated,
}: RepaymentsPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const [payments, setPayments] = useState<PaymentItem[]>([]);
  const [canReview, setCanReview] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(true);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Editable proof / manual repayment fields
  const [amount, setAmount] = useState("");
  const [expenseId, setExpenseId] = useState(initialExpenseId);
  const [paymentMethod, setPaymentMethod] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [payerName, setPayerName] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [transactionDate, setTransactionDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [transactionTime, setTransactionTime] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [uncertainFields, setUncertainFields] = useState<string[]>([]);
  const [confidence, setConfidence] = useState<"high" | "medium" | "low" | null>(null);
  const [possibleDuplicate, setPossibleDuplicate] = useState(false);

  // Treasurer rejection inline state
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const latestLoad = useRef(0);
  const [syncFailed,setSyncFailed] = useState(false);
  async function loadPayments(quiet=false) {
    const sequence = ++latestLoad.current;
    if (demo) {
      setLoadingList(false);
      setCanReview(true);
      setCurrentUserId("demo_treasurer");
      setPayments([
        {
          id: "demo-p1",
          userId: "demo_member_1",
          submittedByName: "Sam",
          amount: 840,
          referenceNumber: "GC-9084127",
          paymentMethod: "GCash",
          payerName: "Sam Santos",
          recipientName: "Jules",
          transactionDate: "2026-12-19",
          transactionTime: "15:20",
          status: "pending",
          statusLabel: "Pending Review",
          verifiedByName: null,
          verifiedAt: null,
          rejectionReason: null,
          createdAt: "2026-12-19T07:20:00Z",
        },
      ]);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setPayments([]);setCanReview(false);setLoadingList(false);
      return;
    }
    if (!quiet) setLoadingList(true);
    try {
      const res = await fetch(`/api/payments?roomId=${encodeURIComponent(roomId)}`, {
        headers: { Authorization: `Bearer ${token}` }, signal:AbortSignal.timeout(8000),
      });
      const body = await res.json().catch(() => null);
      if(sequence!==latestLoad.current) return;
      if (!res.ok || !body?.success) throw Error();
      setSyncFailed(false);
      if (body.success) {
        setPayments(body.payments ?? []);
        setCanReview(Boolean(body.permissions?.canReviewRepayments));
        setCurrentUserId(body.permissions?.currentUserId ?? null);
      }
    } catch {
      if (sequence===latestLoad.current){setPayments([]);setCanReview(false);setSyncFailed(true);}
    } finally {
      if (sequence===latestLoad.current) setLoadingList(false);
    }
  }

  useEffect(() => {
    loadPayments();
    if (demo) return;
    const timer = setInterval(()=>{ if (!document.hidden) void loadPayments(true); },10000);
    return ()=>clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, demo]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function onSelectFile(selected: File | null | undefined) {
    if (!selected) return;
    setError("");
    const extOk = /\.(jpe?g|png|webp)$/i.test(selected.name);
    if (!ALLOWED_MIME.has(selected.type.toLowerCase()) && !extOk) {
      setError("Unsupported file format. Please upload JPG, JPEG, PNG, or WebP.");
      return;
    }
    if (selected.size > MAX_BYTES) {
      setError("Payment proof image exceeds the 8 MB limit.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));
  }

  function clearFile() {
    setShowForm(false);
    setAmount("");
    setReferenceNumber("");
    setPaymentMethod("");
    setPayerName("");
    setRecipientName("");
    setTransactionDate(new Date().toISOString().slice(0,10));
    setTransactionTime("");
    setWarnings([]);
    setUncertainFields([]);
    setConfidence(null);
    setPossibleDuplicate(false);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    if (fileRef.current) fileRef.current.value = "";
    if (cameraRef.current) cameraRef.current.value = "";
  }

  async function handleExtractProof() {
    if (!file || scanning || submitting) return;
    setError("");
    setNotice("");

    if (demo) {
      setError("AI payment proof extraction requires signing in. You can submit manual repayment details below.");
      setShowForm(true);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Session expired. Please sign in again.");
      return;
    }

    setScanning(true);
    try {
      const form = new FormData();
      form.append("proof", file);
      form.append("roomId", roomId);

      const res = await fetch("/api/ai/scan-payment-proof", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form, signal: AbortSignal.timeout(55000),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !body.data) {
        setError(
          body?.error?.message ||
            "Could not extract payment details. Your image is still attached—you can retry or enter details manually."
        );
        setShowForm(true);
        return;
      }

      const d = body.data;
      setAmount(d.currency === "PHP" && d.amount != null ? String(d.amount) : "");
      setPaymentMethod(d.paymentMethod ?? "");
      setReferenceNumber(d.referenceNumber ?? "");
      setPayerName(d.payerName ?? "");
      setRecipientName(d.recipientName ?? "");
      setTransactionDate(d.date ?? new Date().toISOString().slice(0, 10));
      setTransactionTime(d.time ?? "");
      setWarnings(d.currency === "PHP" ? d.warnings ?? [] : [...(d.warnings ?? []), "Check the currency and enter the amount received in PHP."]);
      setUncertainFields(d.uncertainFields ?? []);
      setConfidence(d.confidence ?? null);
      setPossibleDuplicate(Boolean(d.possibleDuplicate));
      setShowForm(true);
    } catch {
      setError("Network error while analyzing payment proof. You can enter payment details manually.");
      setShowForm(true);
    } finally {
      setScanning(false);
    }
  }

  async function handleSubmitRepayment() {
    if (submitting || scanning) return;
    if (!demo && !expenseId) {
      setError("Choose the expense you’re repaying.");
      return;
    }
    setError("");
    setNotice("");

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError("Please enter a valid repayment amount greater than 0.");
      return;
    }

    if (demo) {
      const created: PaymentItem = {
        id: `demo-${Date.now()}`,
        userId: "demo_member_2",
        submittedByName: payerName.trim() || "You",
        amount: Math.round((numericAmount + Number.EPSILON) * 100) / 100,
        referenceNumber: referenceNumber.trim() || null,
        paymentMethod: paymentMethod.trim() || null,
        payerName: payerName.trim() || "You",
        recipientName: recipientName.trim() || null,
        transactionDate: transactionDate || null,
        transactionTime: transactionTime || null,
        status: "pending",
        statusLabel: "Pending Review",
        verifiedByName: null,
        verifiedAt: null,
        rejectionReason: null,
        createdAt: new Date().toISOString(),
      };
      setPayments((prev) => [created, ...prev]);
      setNotice("Repayment submitted with status Pending Review. Awaiting Treasurer approval.");
      setShowForm(false);
      clearFile();
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Session expired. Please sign in again.");
      return;
    }

    setSubmitting(true);
    try {
      const proofImage=file?await prepareProof(file):undefined;
      const res = await fetch("/api/payments", {
        signal:AbortSignal.timeout(12000),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          roomId,
          expenseId,
          amount: numericAmount,
          paymentMethod: paymentMethod.trim() || null,
          referenceNumber: referenceNumber.trim() || null,
          payerName: payerName.trim() || null,
          recipientName: recipientName.trim() || null,
          transactionDate: transactionDate || null,
          transactionTime: transactionTime.trim() || null,
          proofImage,
        }),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error?.message || "Could not submit repayment.");
        return;
      }

      setNotice(
        body.possibleDuplicate
          ? "Submitted as Pending Review (flagged as possible duplicate for Treasurer check)."
          : "Repayment submitted as Pending Review. Balances update only after Treasurer approval."
      );
      clearFile();
      await loadPayments();
    } catch {
      setError("Submission not confirmed. Check the list before retrying. For large images, crop the screenshot to the transaction.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReview(paymentId: string, decision: "approve" | "reject") {
    if (reviewingId) return;
    setError("");
    setNotice("");

    if (decision === "reject" && !rejectReason.trim()) {
      setError("Please provide a rejection reason.");
      return;
    }

    if (demo) {
      setPayments((prev) =>
        prev.map((p) =>
          p.id === paymentId
            ? {
                ...p,
                status: decision === "approve" ? "verified" : "rejected",
                statusLabel: decision === "approve" ? "Approved" : "Rejected",
                verifiedByName: "Jules (Treasurer)",
                verifiedAt: new Date().toISOString(),
                rejectionReason: decision === "reject" ? rejectReason.trim() : null,
              }
            : p
        )
      );
      setRejectingId(null);
      setRejectReason("");
      setNotice(decision === "approve" ? "Repayment approved." : "Repayment rejected.");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) return;

    setReviewingId(paymentId);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}/review`, {
        method: "PATCH",signal:AbortSignal.timeout(12000),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          decision,
          rejectionReason: decision === "reject" ? rejectReason.trim() : undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(body?.error?.message || "Could not update repayment status.");
        return;
      }
      setRejectingId(null);
      setRejectReason("");
      setNotice(
        decision === "approve"
          ? "Repayment approved and group balance updated."
          : "Repayment rejected with reason recorded."
      );
      await loadPayments();
      await onRepaymentUpdated();
    } catch {
      setError("Review not confirmed. Refresh before retrying.");
      await loadPayments();
    } finally {
      setReviewingId(null);
    }
  }

  const isUncertain = (field: string) => uncertainFields.includes(field);

  return (
    <div className="gai-panel">
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => onSelectFile(e.target.files?.[0])}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => onSelectFile(e.target.files?.[0])}
      />

      {/* Submit Payment Proof Card */}
      <div className="gai-card">
        <div className="gai-row-between">
          <div className="rscan-alert-head">
            <ShieldCheck size={17} />
            <span>Submit Payment Proof</span>
          </div>
          <small>Always requires Treasurer approval</small>
        </div>
          {!demo && <select aria-label="Expense to repay" value={expenseId} onChange={e => setExpenseId(e.target.value)}>
            <option value="">Choose the expense to repay</option>
            {expenses.filter(e => e.id && !e.mine).map(e =>
              <option key={e.id} value={e.id}>{e.title} · {new Date(e.date).toLocaleDateString("en-PH")}</option>)}
          </select>}

        {!file ? (
          <div className="gai-actions">
            <button type="button" className="gai-btn-primary" onClick={() => fileRef.current?.click()}>
              <Upload size={15} /> Upload Proof Screenshot
            </button>
            <button type="button" className="gai-btn-secondary" onClick={() => cameraRef.current?.click()}>
              <Camera size={15} /> Take Photo
            </button>
            <button
              type="button"
              className="gai-btn-secondary"
              onClick={() => {
                setError("");
                setShowForm(true);
              }}
            >
              Submit manually
            </button>
          </div>
        ) : (
          <div className="proofAttachment">
            <small>Only you and current owners or treasurers can open the submitted image. It is deleted when approved or rejected. AI extraction sends the image to Gemini.</small>
            <div className="rscan-thumb-strip">
            {previewUrl && <img src={previewUrl} alt="Payment proof preview" />}
            <div className="rscan-preview-info">
              <b>{file.name}</b>
              <small>JPG/PNG/WebP · Ready for Gemini extraction</small>
            </div>
            </div>
            <div className="gai-actions">
              <button type="button" className="gai-btn-secondary" disabled={scanning||submitting} onClick={()=>setShowForm(true)}>Enter details without AI</button>
              <button
                type="button"
                className="gai-btn-primary"
                disabled={scanning||submitting}
                onClick={handleExtractProof}
              >
                {scanning ? (
                  <>
                    <Loader2 size={14} className="rscan-spin" /> Extracting…
                  </>
                ) : (
                  <>
                    <Sparkles size={14} /> Extract with AI
                  </>
                )}
              </button>
              <button type="button" aria-label="Remove proof" className="gai-btn-secondary" disabled={scanning||submitting} onClick={clearFile}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        )}

        {showForm && (
          <>
            {(confidence || possibleDuplicate) && (
              <div className="rscan-badge-group">
                {confidence && <span className={`rscan-badge ${confidence}`}>{confidence} confidence</span>}
                {possibleDuplicate && <span className="rscan-badge low">Possible duplicate proof</span>}
              </div>
            )}

            {warnings.length > 0 && (
              <div className="rscan-alert rscan-alert-warn">
                <div className="rscan-alert-head">
                  <AlertTriangle size={15} />
                  <span>Extraction warnings</span>
                </div>
                <ul>
                  {warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="rscan-grid">
              <div className="rscan-field">
                <span className="rscan-field-label">
                  Amount (PHP) *
                  {isUncertain("amount") && <span className="rscan-uncertain-tag">Check</span>}
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className={`rscan-input ${isUncertain("amount") ? "uncertain" : ""}`}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                />
              </div>

              <div className="rscan-field">
                <span className="rscan-field-label">
                  Payment Method
                  {isUncertain("paymentMethod") && <span className="rscan-uncertain-tag">Check</span>}
                </span>
                <input
                  className="rscan-input"
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  placeholder="GCash, Maya, BPI..."
                />
              </div>

              <div className="rscan-field">
                <span className="rscan-field-label">
                  Reference Number
                  {isUncertain("referenceNumber") && <span className="rscan-uncertain-tag">Check</span>}
                </span>
                <input
                  className={`rscan-input ${isUncertain("referenceNumber") ? "uncertain" : ""}`}
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="Ref / Trace #"
                />
              </div>

              <div className="rscan-field">
                <span className="rscan-field-label">
                  Sender / Payer
                  {isUncertain("payerName") && <span className="rscan-uncertain-tag">Check</span>}
                </span>
                <input
                  className={`rscan-input ${isUncertain("payerName") ? "uncertain" : ""}`}
                  value={payerName}
                  onChange={(e) => setPayerName(e.target.value)}
                  placeholder="Sender name"
                />
              </div>

              <div className="rscan-field">
                <span className="rscan-field-label">
                  Recipient
                  {isUncertain("recipientName") && <span className="rscan-uncertain-tag">Check</span>}
                </span>
                <input
                  className={`rscan-input ${isUncertain("recipientName") ? "uncertain" : ""}`}
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.target.value)}
                  placeholder="Receiver name"
                />
              </div>

              <div className="rscan-field">
                <span className="rscan-field-label">
                  Transaction Date
                  {isUncertain("date") && <span className="rscan-uncertain-tag">Check</span>}
                </span>
                <input
                  type="date"
                  className={`rscan-input ${isUncertain("date") ? "uncertain" : ""}`}
                  value={transactionDate}
                  onChange={(e) => setTransactionDate(e.target.value)}
                />
              </div>
            </div>

            <div className="gai-actions">
              <button
                type="button"
                className="gai-btn-primary"
                disabled={submitting || scanning}
                onClick={handleSubmitRepayment}
              >
                {submitting ? (
                  <>
                    <Loader2 size={14} className="rscan-spin" /> Submitting…
                  </>
                ) : (
                  <>
                    <Check size={15} /> Submit for Treasurer Review
                  </>
                )}
              </button>
              <button type="button" className="gai-btn-secondary" onClick={() => setShowForm(false)}>
                Cancel
              </button>
            </div>
          </>
        )}
      </div>

      {syncFailed && <button type="button" onClick={()=>loadPayments()}>Repayments may be outdated · Retry</button>}
      {error && (
        <div className="rscan-alert rscan-alert-error" role="alert">
          <div className="rscan-alert-head">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        </div>
      )}

      {notice && (
        <div className="rscan-alert gai-card-accent" role="status">
          <div className="rscan-alert-head">
            <Check size={16} />
            <span>{notice}</span>
          </div>
        </div>
      )}

      {/* Repayment History & Treasurer Queue */}
      <div className="gai-card">
        <div className="gai-row-between">
          <strong>Repayments ({payments.length})</strong>
          <small>{canReview ? "Treasurer controls enabled" : "Only Treasurers can approve"}</small>
        </div>

        {loadingList ? (
          <small>Loading repayments…</small>
        ) : payments.length === 0 ? (
          <small>No repayments submitted yet.</small>
        ) : (
          payments.map((p) => {
            const badgeClass =
              p.status === "verified" ? "approved" : p.status === "rejected" ? "rejected" : "pending";
            const bill=expenses.find(e=>e.id===p.expenseId);
            const canAct = canReview && p.status === "pending" && p.userId !== currentUserId;

            return (
              <div key={p.id} className="gai-payment-card">
                {bill&&<b>{bill.title} · {bill.date.slice(0,10)}</b>}
                <div className="gai-row-between">
                  <div>
                    <strong>₱{p.amount.toLocaleString("en-PH", { minimumFractionDigits: 2 })}</strong>
                    <small>
                      {p.submittedByName}
                      {p.paymentMethod ? ` · ${p.paymentMethod}` : ""}
                      {p.referenceNumber ? ` · Ref: ${p.referenceNumber}` : ""}
                    </small>
                  </div>
                  <span className={`gai-status ${badgeClass}`}>{p.statusLabel}</span>
                </div>

                {p.hasProof && reviewingId!==p.id && p.status==="pending" && (canAct||p.userId===currentUserId) && <PrivateProof id={p.id}/>}
                {(p.recipientName || p.transactionDate) && (
                  <small>
                    {p.recipientName ? `To: ${p.recipientName}` : ""}
                    {p.recipientName && p.transactionDate ? " · " : ""}
                    {p.transactionDate ? `Date: ${p.transactionDate}` : ""}
                  </small>
                )}

                {p.status === "rejected" && p.rejectionReason && (
                  <small>Rejection reason: {p.rejectionReason}</small>
                )}

                {p.verifiedByName && (
                  <small>
                    {p.status === "verified" ? "Approved" : "Reviewed"} by {p.verifiedByName}
                  </small>
                )}

                {canAct && (
                  <>
                    <div className="gai-actions">
                      <button
                        type="button"
                        className="gai-btn-primary"
                        disabled={reviewingId === p.id}
                        onClick={() => handleReview(p.id, "approve")}
                      >
                        <Check size={14} /> Approve
                      </button>
                      <button
                        type="button"
                        className="gai-btn-danger"
                        disabled={reviewingId === p.id}
                        onClick={() => setRejectingId(rejectingId === p.id ? null : p.id)}
                      >
                        <XCircle size={14} /> Reject
                      </button>
                    </div>

                    {rejectingId === p.id && (
                      <div className="gai-reject-box">
                        <input
                          className="rscan-input"
                          placeholder="Enter rejection reason (required)"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                        />
                        <button
                          type="button"
                          className="gai-btn-danger"
                          disabled={reviewingId === p.id}
                          onClick={() => handleReview(p.id, "reject")}
                        >
                          Confirm Reject
                        </button>
                      </div>
                    )}
                  </>
                )}

                {p.status === "pending" && p.userId === currentUserId && (
                  <small>Pending review by another group Treasurer/Owner.</small>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

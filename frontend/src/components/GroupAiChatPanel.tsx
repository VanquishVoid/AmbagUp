"use client";

import { useState } from "react";
import { AlertTriangle, Check, Loader2, MessageSquareText, RotateCcw, Sparkles } from "lucide-react";
import { ConfirmedExpensePayload } from "./ReceiptScanModal";
import "./receipt-scan.css";
import "./group-ai.css";

interface ParsedChatDraft {
  intent: "expense" | "payment" | "debt" | "unknown";
  payerName: string | null;
  amount: number | null;
  description: string | null;
  date: string | null;
  currency: string | null;
  category: string | null;
  confidence: "high" | "medium" | "low";
  uncertainFields: string[];
  warnings: string[];
  possibleDuplicate: boolean;
}

interface GroupAiChatPanelProps {
  roomId: string;
  demo?: boolean;
  onConfirmExpense: (payload: ConfirmedExpensePayload) => Promise<void>;
  onSwitchToManualExpense: () => void;
}

const EXAMPLES = [
  "I paid 500 pesos for our lunch.",
  "John paid 250 for transportation.",
  "We spent 1,200 pesos for groceries.",
  "Mary owes me 150 pesos.",
];

export default function GroupAiChatPanel({
  roomId,
  demo = false,
  onConfirmExpense,
  onSwitchToManualExpense,
}: GroupAiChatPanelProps) {
  const [message, setMessage] = useState("");
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const [draft, setDraft] = useState<ParsedChatDraft | null>(null);
  const [description, setDescription] = useState("");
  const [payerName, setPayerName] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("PHP");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState("");

  async function handleParse() {
    if (parsing) return;
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setError("Type an expense-related message first (e.g. 'I paid 500 pesos for our lunch.').");
      return;
    }

    setError("");
    setSuccessMsg("");

    if (demo) {
      setError("AI Chat Parser requires signing in to a real group room. You can use manual expense entry in sample mode.");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Your session expired. Please sign in again.");
      return;
    }

    setParsing(true);
    try {
      const res = await fetch("/api/ai/parse-chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ roomId, message: trimmed }),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !body.data) {
        setError(
          body?.error?.message ||
            "Could not analyze that message right now. You can enter the expense manually."
        );
        return;
      }

      const d: ParsedChatDraft = body.data;
      setDraft(d);
      setDescription(d.description ?? "");
      setPayerName(d.payerName ?? "");
      setAmount(d.amount !== null ? String(d.amount) : "");
      setCurrency(d.currency ?? "PHP");
      setDate(d.date ?? new Date().toISOString().slice(0, 10));
      setCategory(d.category ?? "");
    } catch {
      setError("Network error while reaching AI Chat Parser. You can continue with manual expense entry.");
    } finally {
      setParsing(false);
    }
  }

  async function handleConfirm() {
    if (saving) return;
    setError("");
    const cleanDesc = description.trim();
    const numericAmount = Number(amount);

    if (!cleanDesc) {
      setError("Please enter an expense description before confirming.");
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError("Please enter a valid amount greater than 0 before confirming.");
      return;
    }

    setSaving(true);
    try {
      await onConfirmExpense({
        roomId,
        title: cleanDesc,
        totalAmount: Math.round((numericAmount + Number.EPSILON) * 100) / 100,
        date: date || new Date().toISOString().slice(0, 10),
        currency: currency.trim() || "PHP",
        receiptNumber: null,
        items: [],
      });
      setSuccessMsg(`Confirmed and saved "${cleanDesc}" (${currency || "PHP"} ${numericAmount.toFixed(2)}).`);
      setDraft(null);
      setMessage("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save expense.");
    } finally {
      setSaving(false);
    }
  }

  const isUncertain = (field: string) => Boolean(draft?.uncertainFields.includes(field));

  return (
    <div className="gai-panel">
      <div className="gai-card">
        <div className="gai-row-between">
          <div className="rscan-alert-head">
            <MessageSquareText size={17} />
            <span>AI Expense Chat Parser</span>
          </div>
          <small>Requires your review before saving</small>
        </div>

        <textarea
          className="gai-textarea"
          placeholder='Describe an expense, e.g. "I paid 500 pesos for our lunch."'
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          disabled={parsing}
        />

        <div className="gai-chips">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              className="gai-chip"
              onClick={() => setMessage(ex)}
            >
              {ex}
            </button>
          ))}
        </div>

        <div className="gai-actions">
          <button
            type="button"
            className="gai-btn-primary"
            disabled={parsing || !message.trim()}
            onClick={handleParse}
          >
            {parsing ? (
              <>
                <Loader2 size={15} className="rscan-spin" /> Analyzing…
              </>
            ) : (
              <>
                <Sparkles size={15} /> Parse with Gemini AI
              </>
            )}
          </button>
          <button
            type="button"
            className="gai-btn-secondary"
            onClick={onSwitchToManualExpense}
          >
            Enter manually instead
          </button>
        </div>
      </div>

      {error && (
        <div className="rscan-alert rscan-alert-error" role="alert">
          <div className="rscan-alert-head">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
          <div className="rscan-alert-actions">
            <button type="button" className="gai-btn-secondary" onClick={handleParse}>
              <RotateCcw size={14} /> Retry
            </button>
            <button type="button" className="gai-btn-secondary" onClick={onSwitchToManualExpense}>
              Continue with manual entry
            </button>
          </div>
        </div>
      )}

      {successMsg && (
        <div className="rscan-alert gai-card-accent" role="status">
          <div className="rscan-alert-head">
            <Check size={16} />
            <span>{successMsg}</span>
          </div>
        </div>
      )}

      {draft && (
        <div className="gai-card">
          <div className="gai-row-between">
            <div className="rscan-badge-group">
              <span className={`rscan-badge ${draft.confidence}`}>
                {draft.confidence} confidence
              </span>
              <span className="gai-status neutral">Intent: {draft.intent}</span>
              {draft.possibleDuplicate && (
                <span className="rscan-badge low">Possible duplicate</span>
              )}
            </div>
            <small>Human confirmation required</small>
          </div>

          {draft.warnings.length > 0 && (
            <div className="rscan-alert rscan-alert-warn">
              <div className="rscan-alert-head">
                <AlertTriangle size={15} />
                <span>Please review uncertain details</span>
              </div>
              <ul>
                {draft.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="rscan-grid">
            <div className="rscan-field full">
              <span className="rscan-field-label">
                Description *
                {isUncertain("description") && <span className="rscan-uncertain-tag">Check</span>}
              </span>
              <input
                className={`rscan-input ${isUncertain("description") ? "uncertain" : ""}`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Group lunch"
              />
            </div>

            <div className="rscan-field">
              <span className="rscan-field-label">
                Payer
                {isUncertain("payerName") && <span className="rscan-uncertain-tag">Check</span>}
              </span>
              <input
                className={`rscan-input ${isUncertain("payerName") ? "uncertain" : ""}`}
                value={payerName}
                onChange={(e) => setPayerName(e.target.value)}
                placeholder="Who paid?"
              />
            </div>

            <div className="rscan-field">
              <span className="rscan-field-label">
                Amount ({currency || "PHP"}) *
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
                Date
                {isUncertain("date") && <span className="rscan-uncertain-tag">Check</span>}
              </span>
              <input
                type="date"
                className={`rscan-input ${isUncertain("date") ? "uncertain" : ""}`}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>

            <div className="rscan-field">
              <span className="rscan-field-label">
                Currency
                {isUncertain("currency") && <span className="rscan-uncertain-tag">Check</span>}
              </span>
              <input
                className={`rscan-input ${isUncertain("currency") ? "uncertain" : ""}`}
                value={currency}
                maxLength={5}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                placeholder="PHP"
              />
            </div>

            <div className="rscan-field full">
              <span className="rscan-field-label">Category (optional)</span>
              <input
                className="rscan-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Food, Transport, Groceries..."
              />
            </div>
          </div>

          <div className="gai-actions">
            <button
              type="button"
              className="gai-btn-primary"
              disabled={saving}
              onClick={handleConfirm}
            >
              {saving ? (
                <>
                  <Loader2 size={15} className="rscan-spin" /> Confirming…
                </>
              ) : (
                <>
                  <Check size={15} /> Confirm Expense
                </>
              )}
            </button>
            <button
              type="button"
              className="gai-btn-secondary"
              disabled={saving}
              onClick={() => setDraft(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

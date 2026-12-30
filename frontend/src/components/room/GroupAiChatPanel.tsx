"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  Loader2,
  MessageSquareText,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ConfirmedExpensePayload } from "./ReceiptScanModal";
import "./receipt-scan.css";
import "./group-ai.css";

interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string | null;
  senderName: string;
  text: string;
  type: string;
  createdAt: string;
  mine: boolean;
}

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
  roomName?: string;
  demo?: boolean;
  fullHeight?: boolean;
  onConfirmExpense: (payload: ConfirmedExpensePayload) => Promise<void>;
  onSwitchToManualExpense: () => void;
}

const EXAMPLES = [
  "@AmbagAI Who owes what right now?",
  "@AmbagAI Magkano na total gastos natin?",
  "@AmbagAI I paid 500 pesos for lunch",
  "@AmbagAI Split 1,250 equally for 5 people",
];

const DEMO_MESSAGES: ChatMessage[] = [
  {
    id: "demo-msg-1",
    roomId: "demo",
    senderId: "demo-other",
    senderName: "Mia",
    text: "Hey everyone! Ready for our weekend trip?",
    type: "chat",
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
    mine: false,
  },
  {
    id: "demo-msg-2",
    roomId: "demo",
    senderId: "demo-me",
    senderName: "You",
    text: "I paid 3200 pesos for the van rental.",
    type: "chat",
    createdAt: new Date(Date.now() - 1800_000).toISOString(),
    mine: true,
  },
  {
    id: "demo-msg-ai",
    roomId: "demo",
    senderId: null,
    senderName: "AmbagAI",
    text: "Hi! Mention @AmbagAI or click Ask AI to ask about your group's real balances, total spend, Taglish expense logging, or split calculations.",
    type: "ai",
    createdAt: new Date(Date.now() - 1200_000).toISOString(),
    mine: false,
  },
];

export default function GroupAiChatPanel({
  roomId,
  roomName,
  demo = false,
  fullHeight = false,
  onConfirmExpense,
  onSwitchToManualExpense,
}: GroupAiChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingChat, setLoadingChat] = useState(true);
  const [sending, setSending] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);
  const [chatError, setChatError] = useState("");
  const [deletingMsgId, setDeletingMsgId] = useState<string | null>(null);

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

  const feedEndRef = useRef<HTMLDivElement>(null);

  function loadDraftIntoForm(d: ParsedChatDraft) {
    setDraft(d);
    setDescription(d.description ?? "");
    setPayerName(d.payerName ?? "");
    setAmount(d.amount !== null ? String(d.amount) : "");
    setCurrency(d.currency ?? "PHP");
    setDate(d.date ?? new Date().toISOString().slice(0, 10));
    setCategory(d.category ?? "");
  }

  useEffect(() => {
    let active = true;
    setChatError("");

    if (demo) {
      setMessages(DEMO_MESSAGES.map((m) => ({ ...m, roomId })));
      setLoadingChat(false);
      return;
    }

    async function loadMessages(initial = false) {
      const token = localStorage.getItem("ambagup_token");
      if (!token) {
        if (active) {
          setChatError("Sign in to view group chat messages.");
          setLoadingChat(false);
        }
        return;
      }
      try {
        const res = await fetch(`/api/messages?roomId=${encodeURIComponent(roomId)}`, {
          headers: { Authorization: "Bearer " + token },
        });
        const body = await res.json().catch(() => null);
        if (!active) return;
        if (!res.ok || !body?.success) {
          if (initial) setChatError(body?.error?.message || "Could not load chat messages.");
        } else {
          setMessages(Array.isArray(body.messages) ? body.messages : []);
          setChatError("");
        }
      } catch {
        if (active && initial) setChatError("Network error while loading group chat.");
      } finally {
        if (active && initial) setLoadingChat(false);
      }
    }

    setLoadingChat(true);
    void loadMessages(true);
    const interval = window.setInterval(() => void loadMessages(false), 5000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [roomId, demo]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length, aiThinking]);

  async function handleAskAi(overrideText?: string, skipSaveUserMessage = false) {
    if (aiThinking || sending) return;
    const trimmed = (overrideText ?? message).trim();
    if (!trimmed) {
      setError("Type a question or expense for AmbagAI first (e.g. 'Who owes what right now?').");
      return;
    }

    setError("");
    setChatError("");
    setSuccessMsg("");

    if (demo) {
      const nowIso = new Date().toISOString();
      if (!skipSaveUserMessage) {
        setMessages((prev) => [
          ...prev,
          { id: "demo-u-" + Date.now(), roomId, senderId: "demo-me", senderName: "You", text: trimmed, type: "chat", createdAt: nowIso, mine: true },
          { id: "demo-a-" + (Date.now() + 1), roomId, senderId: null, senderName: "AmbagAI", text: "Sign in to a real group room to ask Gemini AI about your live Supabase balances, expenses, and Taglish expense logging!", type: "ai", createdAt: nowIso, mine: false },
        ]);
        setMessage("");
      }
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Your session expired. Please sign in again.");
      return;
    }

    setAiThinking(true);
    try {
      const res = await fetch("/api/ai/chat-assistant", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ roomId, message: trimmed, skipSaveUserMessage }),
      });

      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) {
        setError(
          body?.error?.message ||
            "AmbagAI is temporarily unavailable. You can still chat normally or enter expenses manually."
        );
        return;
      }

      setMessages((prev) => {
        const next = [...prev];
        if (body.userMessage && !next.some((m) => m.id === body.userMessage.id)) {
          next.push(body.userMessage);
        }
        if (body.aiMessage && !next.some((m) => m.id === body.aiMessage.id)) {
          next.push(body.aiMessage);
        }
        return next;
      });

      if (!skipSaveUserMessage) setMessage("");

      if (body.containsExpense && body.expenseDraft) {
        loadDraftIntoForm(body.expenseDraft);
      }
    } catch {
      setError("Network error while reaching AmbagAI. You can continue chatting or enter expenses manually.");
    } finally {
      setAiThinking(false);
    }
  }

  async function handleSendChat(e?: React.FormEvent) {
    e?.preventDefault();
    if (sending || aiThinking) return;
    const trimmed = message.trim();
    if (!trimmed) return;

    // Mentioning @AmbagAI or @ai automatically invokes the conversational Gemini AI assistant!
    if (/^@(?:ambagai|ai)\b/i.test(trimmed)) {
      await handleAskAi(trimmed, false);
      return;
    }

    setChatError("");
    setError("");
    setSuccessMsg("");

    if (demo) {
      const localMsg: ChatMessage = {
        id: "demo-" + Date.now(),
        roomId,
        senderId: "demo-me",
        senderName: "You",
        text: trimmed,
        type: "chat",
        createdAt: new Date().toISOString(),
        mine: true,
      };
      setMessages((prev) => [...prev, localMsg]);
      setMessage("");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setChatError("Your session expired. Please sign in again.");
      return;
    }

    setSending(true);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ roomId, text: trimmed }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !body.message) {
        setChatError(body?.error?.message || "Could not send message. Please try again.");
        return;
      }
      setMessages((prev) =>
        prev.some((m) => m.id === body.message.id) ? prev : [...prev, body.message]
      );
      setMessage("");
    } catch {
      setChatError("Network error while sending message.");
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteMessage(msgId: string) {
    if (deletingMsgId) return;
    if (demo) {
      setMessages((prev) => prev.filter((m) => m.id !== msgId));
      return;
    }
    const token = localStorage.getItem("ambagup_token");
    if (!token) return;
    setDeletingMsgId(msgId);
    try {
      const res = await fetch(`/api/messages/${encodeURIComponent(msgId)}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + token },
      });
      if (res.ok) {
        setMessages((prev) => prev.filter((m) => m.id !== msgId));
      }
    } finally {
      setDeletingMsgId(null);
    }
  }

  async function handleParse(overrideText?: string) {
    if (parsing) return;
    const trimmed = (overrideText ?? message).trim();
    if (trimmed.length < 3) {
      setError("Type or select an expense-related message first (e.g. 'I paid 500 pesos for our lunch.').");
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
          Authorization: "Bearer " + token,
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

      loadDraftIntoForm(body.data);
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
    <div className={`gai-panel ${fullHeight ? "gai-panel-full" : ""}`}>
      <div className={`gai-card ${fullHeight ? "gai-card-full" : ""}`}>
        <div className="gai-row-between">
          <div className="rscan-alert-head">
            <MessageSquareText size={17} />
            <span>{roomName ? `${roomName} Chat` : "Group Chat"}</span>
            <span className="gchat-ai-pill"><Sparkles size={11} /> @AmbagAI</span>
          </div>
          <small>Type @AmbagAI or click Ask AI</small>
        </div>

        <div className={`gchat-feed ${fullHeight ? "gchat-feed-full" : ""}`} role="log" aria-live="polite" aria-label="Group chat messages">
          {loadingChat ? (
            <div className="gchat-empty">
              <Loader2 size={16} className="rscan-spin" /> Loading group chat…
            </div>
          ) : messages.length === 0 ? (
            <div className="gchat-empty">
              No messages yet. Chat with your group or ask <span className="gchat-sender">@AmbagAI</span> about balances, splits, or expenses!
            </div>
          ) : (
            messages.map((msg) => {
              const isAi = msg.type === "ai" || msg.senderName === "AmbagAI";
              return (
                <div key={msg.id} className={`gchat-msg ${msg.mine ? "mine" : ""} ${isAi ? "ai" : ""}`}>
                  <div className="gchat-meta">
                    {isAi && <Bot size={13} />}
                    <span className="gchat-sender">{msg.mine ? "You" : msg.senderName}</span>
                    {isAi && <span className="gchat-verified-tag">Gemini · Verified ledger</span>}
                    <span>
                      {new Date(msg.createdAt).toLocaleTimeString("en-PH", {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <div className="gchat-bubble">{msg.text}</div>
                  {!isAi && (
                    <div className="gchat-msg-actions">
                      <button
                        type="button"
                        className="gchat-mini-btn"
                        disabled={parsing || aiThinking}
                        onClick={() => handleParse(msg.text)}
                        title="Extract expense details with Gemini AI"
                      >
                        <Sparkles size={12} /> Extract expense
                      </button>
                      {msg.mine && (
                        <button
                          type="button"
                          className="gchat-mini-btn danger"
                          disabled={deletingMsgId === msg.id}
                          onClick={() => handleDeleteMessage(msg.id)}
                          title="Delete message"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          {aiThinking && (
            <div className="gchat-msg ai">
              <div className="gchat-meta">
                <Bot size={13} />
                <span className="gchat-sender">AmbagAI</span>
              </div>
              <div className="gchat-bubble gchat-thinking">
                <Loader2 size={14} className="rscan-spin" /> Reading verified group ledger &amp; thinking…
              </div>
            </div>
          )}
          <div ref={feedEndRef} />
        </div>

        {chatError && (
          <div className="rscan-alert rscan-alert-error" role="alert">
            <div className="rscan-alert-head">
              <AlertTriangle size={15} />
              <span>{chatError}</span>
            </div>
          </div>
        )}

        <form className="gchat-composer" onSubmit={handleSendChat}>
          <input
            type="text"
            className="gchat-input"
            maxLength={1000}
            placeholder='Chat or ask @AmbagAI (e.g. "Who owes what?" or "I paid 500 for lunch")'
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            disabled={sending || aiThinking || parsing}
          />
          <button
            type="button"
            className="gchat-ask-btn"
            disabled={aiThinking || sending || !message.trim()}
            onClick={() => handleAskAi()}
            title="Send message and get an instant Gemini AI reply"
          >
            {aiThinking ? <Loader2 size={15} className="rscan-spin" /> : <Sparkles size={15} />}
            Ask AI
          </button>
          <button
            type="submit"
            className="gai-btn-primary"
            disabled={sending || aiThinking || !message.trim()}
            aria-label="Send message"
          >
            {sending ? <Loader2 size={15} className="rscan-spin" /> : <Send size={15} />}
            Send
          </button>
        </form>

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
            className="gai-btn-secondary"
            onClick={onSwitchToManualExpense}
          >
            Add expense manually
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
            <button type="button" className="gai-btn-secondary" onClick={() => handleAskAi()}>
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

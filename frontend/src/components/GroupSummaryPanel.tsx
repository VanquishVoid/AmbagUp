"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, Sparkles } from "lucide-react";
import "./receipt-scan.css";
import "./group-ai.css";

interface SummaryData {
  roomId: string;
  roomName: string;
  currency: string;
  overview: {
    totalExpenses: number;
    totalApprovedPayments: number;
    totalPendingRepayments: number;
    totalRejectedRepayments: number;
    expenseCount: number;
    approvedPaymentCount: number;
    pendingRepaymentCount: number;
    totalTransactions: number;
    totalOutstandingBalance: number;
  };
  members: Array<{
    userId: string;
    name: string;
    role: string;
    totalPaid: number;
    totalOwed: number;
    totalApprovedPayments: number;
    pendingRepayments: number;
    outstandingBalance: number | null;
    paymentStatus: "settled" | "owes" | "owed" | "needs_review";
  }>;
  recentExpenses: Array<{
    id: string;
    title: string;
    payerName: string;
    amount: number;
    date: string;
    category: string | null;
  }>;
  aiSummary: string | null;
  aiAvailable: boolean;
  aiNotice?: string;
}

interface GroupSummaryPanelProps {
  roomId: string;
  roomName: string;
  demo?: boolean;
  demoExpenses?: Array<{ title: string; amount: number; date: string; mine?: boolean }>;
}

const peso = (n: number) =>
  "₱" + Math.abs(n).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function GroupSummaryPanel({
  roomId,
  roomName,
  demo = false,
  demoExpenses = [],
}: GroupSummaryPanelProps) {
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadSummary(includeAi = true) {
    setError("");
    if (demo) {
      const total = demoExpenses.reduce((s, e) => s + e.amount, 0);
      setSummary({
        roomId,
        roomName,
        currency: "PHP",
        overview: {
          totalExpenses: total,
          totalApprovedPayments: 0,
          totalPendingRepayments: 840,
          totalRejectedRepayments: 0,
          expenseCount: demoExpenses.length,
          approvedPaymentCount: 0,
          pendingRepaymentCount: 1,
          totalTransactions: demoExpenses.length,
          totalOutstandingBalance: total / 2,
        },
        members: [
          {
            userId: "demo-1",
            name: "Jules",
            role: "owner",
            totalPaid: demoExpenses.filter((e) => e.mine).reduce((s, e) => s + e.amount, 0),
            totalOwed: total / 4,
            totalApprovedPayments: 0,
            pendingRepayments: 0,
            outstandingBalance: -840,
            paymentStatus: "owes",
          },
        ],
        recentExpenses: demoExpenses.map((e, i) => ({
          id: `demo-${i}`,
          title: e.title,
          payerName: e.mine ? "Jules" : "Group member",
          amount: e.amount,
          date: e.date,
          category: null,
        })),
        aiSummary: null,
        aiAvailable: false,
        aiNotice: "Sign in to a real group room to generate a live Gemini narrative over your Supabase records.",
      });
      setLoading(false);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setError("Sign in to view verified group summaries.");
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(
        `/api/ai/group-summary?roomId=${encodeURIComponent(roomId)}&includeAi=${includeAi ? "true" : "false"}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success || !body.data) {
        setError(body?.error?.message || "Could not load group financial summary.");
        return;
      }
      setSummary(body.data);
    } catch {
      setError("Network error while loading group summary.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSummary(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, demo]);

  if (loading) {
    return (
      <div className="gai-panel">
        <div className="gai-card">
          <div className="rscan-alert-head">
            <Loader2 size={16} className="rscan-spin" />
            <span>Computing verified group summary…</span>
          </div>
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="gai-panel">
        <div className="rscan-alert rscan-alert-error" role="alert">
          <div className="rscan-alert-head">
            <AlertTriangle size={16} />
            <span>{error || "Summary unavailable."}</span>
          </div>
          <div className="rscan-alert-actions">
            <button type="button" className="gai-btn-secondary" onClick={() => loadSummary(true)}>
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="gai-panel">
      {/* AI Financial Explanation (built strictly from verified backend numbers) */}
      <div className="gai-card gai-card-accent">
        <div className="gai-row-between">
          <div className="rscan-alert-head">
            <Sparkles size={16} />
            <span>AI Financial Summary</span>
          </div>
          <button type="button" className="gai-btn-secondary" onClick={() => loadSummary(true)}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
        {summary.aiSummary ? (
          <p className="gai-narrative">{summary.aiSummary}</p>
        ) : (
          <small>
            {summary.aiNotice ||
              "AI explanation is currently unavailable. All financial totals below are calculated directly from Supabase."}
          </small>
        )}
      </div>

      {/* Authoritative Financial Overview */}
      <div className="gai-stats-grid">
        <div className="gai-stat">
          <small>Total Group Expenses</small>
          <strong>{peso(summary.overview.totalExpenses)}</strong>
        </div>
        <div className="gai-stat">
          <small>Approved Payments</small>
          <strong>{peso(summary.overview.totalApprovedPayments)}</strong>
        </div>
        <div className="gai-stat">
          <small>Pending Repayments ({summary.overview.pendingRepaymentCount})</small>
          <strong>{peso(summary.overview.totalPendingRepayments)}</strong>
        </div>
        <div className="gai-stat">
          <small>Outstanding Balances</small>
          <strong>{peso(summary.overview.totalOutstandingBalance)}</strong>
        </div>
      </div>
      <small>
        Recorded transactions: {summary.overview.totalTransactions} ({summary.overview.expenseCount} expenses ·{" "}
        {summary.overview.approvedPaymentCount} approved payments)
      </small>

      {/* Member Summary */}
      <div className="gai-card">
        <strong>Member Summary</strong>
        {summary.members.length === 0 ? (
          <small>No members recorded yet.</small>
        ) : (
          summary.members.map((m) => (
            <div key={m.userId} className="gai-member-row">
              <div>
                <strong>{m.name}</strong>
                <small>
                  Paid: {peso(m.totalPaid)} · Owed: {peso(m.totalOwed)} · Approved payments:{" "}
                  {peso(m.totalApprovedPayments)}
                  {m.pendingRepayments > 0 ? ` · Pending: ${peso(m.pendingRepayments)}` : ""}
                </small>
              </div>
              <div style={{ textAlign: "right" }}>
                <span
                  className={`gai-status ${
                    m.paymentStatus === "settled" || m.paymentStatus === "owed"
                      ? "approved"
                      : m.paymentStatus === "owes"
                        ? "pending"
                        : "rejected"
                  }`}
                >
                  {m.paymentStatus === "settled"
                    ? "Settled"
                    : m.paymentStatus === "owes"
                      ? `Owes ${peso(m.outstandingBalance ?? 0)}`
                      : m.paymentStatus === "owed"
                        ? `Owed ${peso(m.outstandingBalance ?? 0)}`
                        : "Needs review"}
                </span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Recent Expenses */}
      <div className="gai-card">
        <strong>Recent Expenses</strong>
        {summary.recentExpenses.length === 0 ? (
          <small>No recorded expenses yet.</small>
        ) : (
          summary.recentExpenses.slice(0, 8).map((e) => (
            <div key={e.id} className="gai-member-row">
              <div>
                <strong>{e.title}</strong>
                <small>
                  Paid by {e.payerName} · {e.date}
                  {e.category ? ` · ${e.category}` : ""}
                </small>
              </div>
              <strong>{peso(e.amount)}</strong>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

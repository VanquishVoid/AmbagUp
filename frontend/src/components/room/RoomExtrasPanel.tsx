"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Download, History, Plus, Trash2, UserPlus } from "lucide-react";
import {
  CATEGORY_COLORS,
  ExpenseCategory,
  getBudgetBurnStatus,
  inferExpenseCategory,
} from "@/lib/expenseMeta";
import { downloadReceiptSummaryPng } from "@/lib/summaryCardPng";

interface RoomExpense {
  id?: string;
  title: string;
  amount: number;
  date: string;
  mine?: boolean;
  category?: string;
}

interface GhostMember {
  id: string;
  name: string;
  shareAmount: number;
  paid: boolean;
  addedAt: string;
}

interface RoomExtrasPanelProps {
  roomId: string;
  roomName: string;
  memberCount: number;
  goalAmount?: number;
  inviteCode?: string | null;
  expenses: RoomExpense[];
}

const peso = (v: number) =>
  "₱" +
  Number(v || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function RoomExtrasPanel({
  roomId,
  roomName,
  memberCount,
  goalAmount = 0,
  inviteCode,
  expenses,
}: RoomExtrasPanelProps) {
  const storageKey = `ambagup_guests_${roomId}`;
  const [guests, setGuests] = useState<GhostMember[]>([]);
  const [guestName, setGuestName] = useState("");
  const [guestShare, setGuestShare] = useState("");
  const [pngMessage, setPngMessage] = useState("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) setGuests(JSON.parse(raw) as GhostMember[]);
      else setGuests([]);
    } catch {
      setGuests([]);
    }
  }, [storageKey]);

  const saveGuests = (next: GhostMember[]) => {
    setGuests(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const totalSpent = useMemo(
    () => expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [expenses]
  );

  const budgetBurn = useMemo(
    () => getBudgetBurnStatus(totalSpent, goalAmount),
    [totalSpent, goalAmount]
  );

  // Category breakdown
  const categoryBreakdown = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    for (const e of expenses) {
      const cat = inferExpenseCategory(e.title, e.category);
      map.set(cat, (map.get(cat) ?? 0) + Number(e.amount || 0));
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([category, amount]) => ({
        category,
        amount,
        pct: totalSpent > 0 ? Math.round((amount / totalSpent) * 100) : 0,
        color: CATEGORY_COLORS[category],
      }));
  }, [expenses, totalSpent]);

  // Chronological audit trail derived from expenses + guest updates
  const auditEvents = useMemo(() => {
    const list: Array<{ id: string; label: string; date: string; amount?: number }> = [];
    for (const e of expenses) {
      list.push({
        id: "exp-" + (e.id || e.title + e.date),
        label: `${e.mine ? "You" : "Member"} logged "${e.title}"`,
        date: e.date,
        amount: e.amount,
      });
    }
    for (const g of guests) {
      list.push({
        id: "guest-" + g.id,
        label: `Guest "${g.name}" ${g.paid ? "marked paid" : "added to split"}`,
        date: g.addedAt,
        amount: g.shareAmount > 0 ? g.shareAmount : undefined,
      });
    }
    return list
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 12);
  }, [expenses, guests]);

  const handleAddGuest = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = guestName.trim();
    if (!trimmed) return;
    const share = Math.max(0, Number(guestShare) || 0);
    const next: GhostMember = {
      id: "g_" + Date.now(),
      name: trimmed,
      shareAmount: Math.round((share + Number.EPSILON) * 100) / 100,
      paid: false,
      addedAt: new Date().toISOString(),
    };
    saveGuests([next, ...guests]);
    setGuestName("");
    setGuestShare("");
  };

  const toggleGuestPaid = (id: string) => {
    saveGuests(
      guests.map((g) => (g.id === id ? { ...g, paid: !g.paid } : g))
    );
  };

  const removeGuest = (id: string) => {
    saveGuests(guests.filter((g) => g.id !== id));
  };

  const handleDownloadPng = () => {
    try {
      downloadReceiptSummaryPng({
        groupName: roomName,
        memberCount: memberCount + guests.length,
        totalSpent,
        goalAmount,
        inviteCode,
        expenses,
      });
      setPngMessage("Receipt PNG downloaded! Ready to share in Messenger.");
      setTimeout(() => setPngMessage(""), 3500);
    } catch {
      setPngMessage("Could not generate PNG image.");
    }
  };

  return (
    <div style={{ display: "grid", gap: 14, marginTop: 14 }}>
      {/* Shareable PNG Receipt Summary Card + Budget Burn Alert */}
      <div className="gai-card">
        <div className="gai-row-between" style={{ gap: 10, flexWrap: "wrap" }}>
          <div>
            <strong>Shareable Resibo Card (PNG)</strong>
            <small style={{ display: "block", opacity: 0.75 }}>
              Export a clean receipt graphic ready to drop into Messenger or Discord.
            </small>
          </div>
          <button
            type="button"
            className="gai-btn-secondary"
            onClick={handleDownloadPng}
          >
            <Download size={14} /> Download PNG
          </button>
        </div>
        {pngMessage && (
          <small style={{ display: "block", marginTop: 6, color: "#16a34a", fontWeight: 600 }}>
            {pngMessage}
          </small>
        )}
        {budgetBurn && (
          <div
            style={{
              marginTop: 10,
              padding: "8px 10px",
              borderRadius: 8,
              fontSize: 12,
              fontWeight: 600,
              background:
                budgetBurn.level === "exceeded"
                  ? "rgba(239, 68, 68, 0.14)"
                  : budgetBurn.level === "warning"
                  ? "rgba(245, 158, 11, 0.16)"
                  : "rgba(34, 197, 94, 0.12)",
              color:
                budgetBurn.level === "exceeded"
                  ? "#dc2626"
                  : budgetBurn.level === "warning"
                  ? "#b45309"
                  : "#15803d",
            }}
          >
            {budgetBurn.message}
          </div>
        )}
      </div>

      {/* Expense Category Breakdown */}
      {categoryBreakdown.length > 0 && (
        <div className="gai-card">
          <strong>Category Breakdown</strong>
          <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
            {categoryBreakdown.map((row) => (
              <div key={row.category}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 12,
                    marginBottom: 4,
                  }}
                >
                  <span>
                    <span
                      style={{
                        display: "inline-block",
                        width: 8,
                        height: 8,
                        borderRadius: 99,
                        background: row.color,
                        marginRight: 6,
                      }}
                    />
                    {row.category}
                  </span>
                  <strong>
                    {peso(row.amount)} ({row.pct}%)
                  </strong>
                </div>
                <div
                  style={{
                    height: 6,
                    borderRadius: 99,
                    background: "rgba(128,128,128,0.18)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: `${row.pct}%`,
                      background: row.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ghost / Unregistered Members */}
      <div className="gai-card">
        <div className="gai-row-between">
          <strong>
            <UserPlus size={14} style={{ display: "inline", marginRight: 6 }} />
            Guest / Unregistered Members ({guests.length})
          </strong>
          <small style={{ opacity: 0.7 }}>No account required</small>
        </div>
        <form
          onSubmit={handleAddGuest}
          style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}
        >
          <input
            type="text"
            placeholder="Guest name (e.g. Juan)"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            maxLength={40}
            style={{
              flex: "1 1 140px",
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid rgba(128,128,128,0.3)",
              background: "transparent",
              fontSize: 13,
            }}
          />
          <input
            type="number"
            min="0"
            step="0.01"
            placeholder="Share (₱)"
            value={guestShare}
            onChange={(e) => setGuestShare(e.target.value)}
            style={{
              width: 110,
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid rgba(128,128,128,0.3)",
              background: "transparent",
              fontSize: 13,
            }}
          />
          <button type="submit" className="gai-btn-secondary">
            <Plus size={14} /> Add Guest
          </button>
        </form>

        {guests.length > 0 && (
          <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
            {guests.map((g) => (
              <div
                key={g.id}
                className="gai-member-row"
                style={{ alignItems: "center" }}
              >
                <div>
                  <strong>{g.name}</strong>
                  <small style={{ display: "block" }}>
                    Guest share: {peso(g.shareAmount)}
                  </small>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => toggleGuestPaid(g.id)}
                    className={`gai-status ${g.paid ? "approved" : "pending"}`}
                    style={{ cursor: "pointer", border: "none" }}
                  >
                    {g.paid ? (
                      <>
                        <Check size={12} style={{ display: "inline", marginRight: 3 }} />
                        Paid
                      </>
                    ) : (
                      "Mark Paid"
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeGuest(g.id)}
                    aria-label={`Remove ${g.name}`}
                    className="gai-btn-secondary"
                    style={{ padding: "4px 6px" }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Chronological Activity / Audit Log */}
      <div className="gai-card">
        <strong>
          <History size={14} style={{ display: "inline", marginRight: 6 }} />
          Room Activity &amp; Audit Log
        </strong>
        {auditEvents.length === 0 ? (
          <small style={{ display: "block", marginTop: 6, opacity: 0.7 }}>
            No activity recorded yet.
          </small>
        ) : (
          <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
            {auditEvents.map((ev) => (
              <div
                key={ev.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 12,
                  paddingBottom: 6,
                  borderBottom: "1px dashed rgba(128,128,128,0.2)",
                }}
              >
                <span>{ev.label}</span>
                <span style={{ opacity: 0.75, whiteSpace: "nowrap" }}>
                  {ev.amount !== undefined ? `${peso(ev.amount)} · ` : ""}
                  {new Date(ev.date).toLocaleDateString("en-PH", {
                    month: "short",
                    day: "numeric",
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

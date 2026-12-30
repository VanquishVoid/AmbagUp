import { Buffer } from "node:buffer";
import { cents } from "./balance";

export function paymentParams(room: string, user: string, member: unknown, body?: unknown) {
  if (member != null && (typeof member !== "string" || !/^[\w-]{1,100}$/.test(member))) return null;
  const params = { p_room: room, p_user: user, p_member: member ?? null };
  if (body === undefined) return { ...params, p_action: null };
  if (member != null || !body || typeof body !== "object") return null;
  const { method, holder, number, bank, qr, remove } = body as Record<string, unknown>;
  if (typeof method !== "string" || !["GCash", "Maya", "Bank"].includes(method)) return null;
  if (remove === true && Object.keys(body).length === 2) return { ...params, p_action: { method, remove } };
  const label = (v: unknown) =>
    typeof v === "string" &&
    v.trim().length > 0 &&
    v.length <= 80 &&
    !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(v);
  if (
    Object.keys(body).length !== 5 ||
    !label(holder) ||
    typeof number !== "string" ||
    typeof qr !== "string"
  )
    return null;
  if (
    method === "Bank" ? !label(bank) || !/^\d{5,24}$/.test(number) : bank !== "" || !/^09\d{9}$/.test(number)
  )
    return null;
  if (qr) {
    if (qr.length > 80000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(qr))
      return null;
    const png = Buffer.from(qr.slice(22), "base64");
    if (
      png.length < 60 ||
      png.toString("ascii", 12, 16) !== "IHDR" ||
      png.readUInt32BE(16) !== 400 ||
      png.readUInt32BE(20) !== 400 ||
      png.toString("ascii", png.length - 8, png.length - 4) !== "IEND"
    )
      return null;
  }
  return { ...params, p_action: { method, holder, number, bank, qr } };
}

export type Ledger = {
  asOf: string;
  members: { id: string; name: string }[];
  bills: {
    id: string;
    title: string;
    date: string;
    paid_by: string;
    total_amount: number;
    splits: Record<string, number>;
  }[];
  payments: {
    id: string;
    created_at: string;
    expense_id: string;
    user_id: string;
    amount: number;
    status: string;
    verified_by: string | null;
    verified_at: string | null;
  }[];
  fund: { request_id: string; created_at: string; user_id: string; subject_id: string; amount: number }[];
};
export function liquidation({ asOf, members, bills, payments, fund }: Ledger) {
  if (bills.length > 2000 || payments.length > 5000 || fund.length > 5000) return "limit";
  const names = new Map(members.map((m, i) => [m.id, m.name + " (#" + (i + 1) + ")"]));
  function name(id: string) {
    if (!names.has(id)) names.set(id, "Former member #" + (names.size + 1));
    return names.get(id)!;
  }
  const rows: string[][] = [];
  const totals = {
    expenses: 0,
    owed: 0,
    verified: 0,
    pending: 0,
    rejected: 0,
    outstanding: 0,
    contributions: 0,
  };
  const byBill = new Map<string, Ledger["payments"]>();
  for (const p of payments) {
    const list = byBill.get(p.expense_id) ?? [];
    list.push(p);
    byBill.set(p.expense_id, list);
  }
  const php = (v: number) => (v / 100).toFixed(2);
  const header = [
    "Record",
    "Date / UTC",
    "Bill ID",
    "Expense",
    "Member",
    "Paid by / recorded by",
    "Amount PHP",
    "Verified PHP",
    "Outstanding PHP",
    "Status",
    "Reviewer",
    "Review UTC",
    "Transaction ID",
  ];
  for (const b of bills) {
    const total = cents(b.total_amount);
    if (!(total > 0) || !b.paid_by || !b.splits || Array.isArray(b.splits)) return null;
    const shares = Object.entries(b.splits);
    if (shares.reduce((sum, [, v]) => sum + cents(v), 0) !== total) return null;
    totals.expenses += total;
    const credits = new Map<string, number>();
    rows.push(["Expense", b.date, b.id, b.title, "", name(b.paid_by), php(total)]);
    for (const p of byBill.get(b.id) ?? []) {
      const amount = cents(p.amount);
      if (
        !(amount > 0) ||
        p.user_id === b.paid_by ||
        !Object.prototype.hasOwnProperty.call(b.splits, p.user_id)
      )
        return null;
      if (p.status === "verified") {
        if (!p.verified_by?.trim() || p.verified_by === p.user_id) return null;
        credits.set(p.user_id, (credits.get(p.user_id) ?? 0) + amount);
      } else if (p.status !== "pending" && p.status !== "rejected") return null;
      totals[p.status] += amount;
      rows.push([
        "Repayment",
        p.created_at,
        b.id,
        b.title,
        name(p.user_id),
        name(b.paid_by),
        php(amount),
        "",
        "",
        p.status,
        p.verified_by ? name(p.verified_by) : "",
        p.verified_at ?? "",
        p.id,
      ]);
    }
    byBill.delete(b.id);
    for (const [id, value] of shares) {
      const share = cents(value),
        paid = credits.get(id) ?? 0,
        own = id === b.paid_by;
      const due = own ? 0 : share - paid;
      if (due < 0) return null;
      if (!own) totals.owed += share;
      totals.outstanding += due;
      rows.push([
        "Share",
        b.date,
        b.id,
        b.title,
        name(id),
        name(b.paid_by),
        php(share),
        php(paid),
        php(due),
        own ? "Self-funded" : due ? "Open" : "Settled",
      ]);
    }
  }
  if (byBill.size) return null;
  for (const c of fund) {
    const amount = cents(c.amount);
    if (!(amount > 0)) return null;
    totals.contributions += amount;
    rows.push([
      "Contribution",
      c.created_at,
      "",
      "",
      name(c.subject_id),
      name(c.user_id),
      php(amount),
      "",
      "",
      "Recorded",
      "",
      "",
      c.request_id,
    ]);
  }
  if (
    !Object.values(totals).every(Number.isSafeInteger) ||
    totals.owed - totals.verified !== totals.outstanding
  )
    return null;
  return {
    asOf,
    header,
    rows: rows.map((row) => header.map((_, i) => row[i] ?? "")),
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v / 100])),
  };
}

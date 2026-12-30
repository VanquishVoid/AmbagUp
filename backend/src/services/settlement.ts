import { cents } from "./balance";

type Entry = { id: string; net: number };
type Transfer = { from: string; to: string; amount: number };

// Each independent zero-sum component of k members needs at least k-1 transfers.
// Maximize zero-sum boundaries in an ordering, then settle each component separately.
function components(entries: Entry[]) {
  const size = 1 << entries.length;
  const best = new Uint8Array(size),
    last = new Uint8Array(size);
  const sums = new Float64Array(size);
  for (let mask = 1; mask < size; mask++) {
    for (let bits = mask; bits; bits &= bits - 1) {
      const bit = bits & -bits,
        i = 31 - Math.clz32(bit),
        rest = mask ^ bit;
      if (bits === mask || best[rest] > best[mask]) {
        best[mask] = best[rest];
        last[mask] = i;
        sums[mask] = sums[rest] + entries[i].net;
      }
    }
    if (sums[mask] === 0) best[mask]++;
  }
  const groups: Entry[][] = [];
  let group: Entry[] = [];
  for (let mask = size - 1; mask;) {
    const i = last[mask];
    group.push(entries[i]);
    mask ^= 1 << i;
    if (!sums[mask]) {
      groups.push(group);
      group = [];
    }
  }
  return groups;
}

export function simplify(balances: Record<string, number>) {
  const entries = Object.entries(balances)
    .filter(([, v]) => v !== 0)
    .map(([id, net]) => ({ id, net }));
  if (
    entries.some((e) => !Number.isSafeInteger(e.net)) ||
    !Number.isSafeInteger(entries.reduce((s, e) => s + Math.abs(e.net), 0)) ||
    entries.reduce((s, e) => s + e.net, 0) !== 0
  )
    return null;
  const minimum = entries.length <= 14;
  const transfers: Transfer[] = [];
  for (const group of minimum ? components(entries) : [entries]) {
    const debtors = group.filter((e) => e.net < 0).sort((a, b) => a.net - b.net);
    const creditors = group.filter((e) => e.net > 0).sort((a, b) => b.net - a.net);
    let j = 0;
    for (const debtor of debtors) {
      while (debtor.net < 0) {
        const creditor = creditors[j];
        const amount = Math.min(-debtor.net, creditor.net);
        transfers.push({ from: debtor.id, to: creditor.id, amount: amount / 100 });
        debtor.net += amount;
        creditor.net -= amount;
        if (!creditor.net) j++;
      }
    }
  }
  return { minimum, transfers };
}

interface Bill {
  id: string;
  title: string;
  paid_by: string;
  total_amount: number;
  splits: Record<string, number>;
  created_at: string;
}
interface Row {
  expense_id: string;
  user_id: string;
  amount: number;
  status: string;
  verified_by: string;
  created_at: string;
}
export interface Snapshot {
  members: { id: string }[];
  bills: Bill[];
  rows: Row[];
  conflict?: string;
  overflow?: boolean;
}

export function roomSummary({ members, bills, rows, overflow, ...activity }: Snapshot, viewer: string) {
  const invalid = { ...activity, members, plan: null, cards: [], dues: [], badges: {} };
  if (overflow) return invalid;
  const people = new Map(
    members.map(({ id }) => [id, { net: 0, owed: 0, paid: 0, early: false, reviews: new Set<string>() }]),
  );
  const payments = new Map<string, Row[]>();
  for (const row of rows) {
    if (row.status === "pending" || row.status === "rejected") continue;
    if (row.status !== "verified") return invalid;
    const list = payments.get(row.expense_id) ?? [];
    list.push(row);
    payments.set(row.expense_id, list);
  }
  const cards = [],
    dues = [];
  for (const bill of bills) {
    const payer = people.get(bill.paid_by);
    if (!payer || !bill.splits || Array.isArray(bill.splits) || !(cents(bill.total_amount) > 0))
      return invalid;
    const shares = Object.entries(bill.splits);
    if (shares.reduce((sum, [, v]) => sum + cents(v), 0) !== cents(bill.total_amount)) return invalid;
    const paid = new Map<string, number>(),
      early = new Map<string, number>();
    for (const row of payments.get(bill.id) ?? []) {
      const amount = cents(row.amount);
      if (
        !(amount > 0) ||
        row.user_id === bill.paid_by ||
        !Object.prototype.hasOwnProperty.call(bill.splits, row.user_id) ||
        typeof row.verified_by !== "string" ||
        !row.verified_by.trim() ||
        row.verified_by === row.user_id
      )
        return invalid;
      paid.set(row.user_id, (paid.get(row.user_id) ?? 0) + amount);
      const elapsed = Date.parse(row.created_at) - Date.parse(bill.created_at);
      if (elapsed >= 0 && elapsed <= 86400000) early.set(row.user_id, (early.get(row.user_id) ?? 0) + amount);
      people.get(row.verified_by)?.reviews.add(bill.id);
    }
    payments.delete(bill.id);
    let remaining = 0,
      due = 0;
    for (const [id, v] of shares) {
      if (id === bill.paid_by) continue;
      const debtor = people.get(id),
        share = cents(v),
        credit = paid.get(id) ?? 0;
      if (!debtor || credit > share) return invalid;
      if (share > 0 && early.get(id) === share) debtor.early = true;
      debtor.owed += share;
      debtor.paid += credit;
      const outstanding = share - credit;
      debtor.net -= outstanding;
      payer.net += outstanding;
      remaining += outstanding;
      if (id === viewer) due = outstanding;
    }
    if (due > 0) dues.push({ id: bill.id, title: bill.title, payer: bill.paid_by, due: due / 100 });
    if (cards.length < 60)
      cards.push({
        id: bill.id,
        title: bill.title,
        payer: bill.paid_by,
        amount: bill.total_amount,
        created_at: bill.created_at,
        due: due / 100,
        remaining: remaining / 100,
      });
  }
  if (payments.size) return invalid;
  const plan = simplify(Object.fromEntries([...people].map(([id, p]) => [id, p.net])));
  if (!plan) return invalid;
  const badges = Object.fromEntries(
    [...people].map(([id, p]) => [
      id,
      [
        p.early && "Early Bird Payer",
        p.reviews.size >= 3 && "Treasurer MVP",
        p.owed > 0 && p.owed === p.paid && "100% Settled",
      ].filter(Boolean),
    ]),
  );
  return { ...activity, members, plan, badges, cards, dues };
}

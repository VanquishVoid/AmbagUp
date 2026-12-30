type Expense = {
  id: string;
  total_amount: number;
  paid_by: string | null;
  splits: unknown;
};
type Payment = { expense_id: string | null; user_id: string; amount: number; status: string };

export function cents(value: unknown) {
  if (typeof value !== "number" || value < 0) return NaN;
  const result = Math.round(value * 100);
  return Number.isSafeInteger(result) && Math.abs(result / 100 - value) < 1e-7 ? result : NaN;
}

// Positive means the member is owed money. Never guess shares from current membership.
export function balance(user: string, expenses: Expense[], payments: Payment[]) {
  let net = 0;
  const outstanding = new Map<string, Map<string, number>>();
  const byId = new Map(expenses.map(expense => [expense.id, expense]));
  for (const expense of expenses) {
    const { paid_by, splits } = expense;
    if (!paid_by || !splits || typeof splits !== "object" || Array.isArray(splits)) return null;
    const shares = Object.entries(splits).map(([id, amount]) => [id, cents(amount)] as const);
    const total = cents(expense.total_amount);
    if (!shares.length || shares.reduce((sum, [, amount]) => sum + amount, 0) !== total) return null;
    outstanding.set(expense.id, new Map(shares));
    if (paid_by === user) net += total;
    net -= shares.find(([id]) => id === user)?.[1] ?? 0;
  }
  for (const payment of payments) {
    if (
      [
        "pending",
        "pending_verification",
        "processing",
        "failed",
        "expired",
        "cancelled",
        "rejected",
        "refunded",
      ].includes(payment.status)
    ) {
      continue;
    }
    const expense = payment.expense_id && byId.get(payment.expense_id);
    if (
      !expense ||
      (payment.status !== "verified" && payment.status !== "paid") ||
      payment.user_id === expense.paid_by
    ) {
      return null;
    }
    const amount = cents(payment.amount);
    const remaining = outstanding.get(expense.id);
    const due = remaining?.get(payment.user_id);
    if (!remaining || due === undefined || !(amount > 0 && amount <= due)) return null;
    remaining.set(payment.user_id, due - amount);
    if (payment.user_id === user) net += amount;
    if (expense.paid_by === user) net -= amount;
  }
  return Number.isSafeInteger(net) ? net / 100 : null;
}

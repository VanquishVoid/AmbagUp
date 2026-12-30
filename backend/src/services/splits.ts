import { cents } from "./balance";

// Only server-fetched members may be assigned a share. Sort IDs to break rounding ties.
export function splitExpense(members: string[], total: number, mode: unknown = "equal", input?: unknown) {
  const ids = [...new Set(members)].sort();
  const amount = cents(total);
  if (!ids.length || !(amount > 0) || total > 999999999) return null;
  let values: number[];
  if (mode === "equal") {
    values = ids.map((_, i) => Math.floor(amount / ids.length) + Number(i < amount % ids.length));
  } else if (mode === "itemized") {
    if (!Array.isArray(input) || !input.length || input.length > 200) return null;
    const sums = new Map(ids.map((id) => [id, 0]));
    for (const row of input) {
      const price = cents(row?.amount);
      if (!(price > 0) || !sums.has(row.member)) return null;
      sums.set(row.member, sums.get(row.member)! + price);
    }
    values = [...sums.values()];
  } else if (mode === "exact" || mode === "percentage") {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).length !== ids.length
    )
      return null;
    values = ids.map((id) => cents((input as Record<string, unknown>)[id]));
    if (values.some((v) => !Number.isSafeInteger(v))) return null;
    if (mode === "percentage") {
      if (values.reduce((sum, v) => sum + v, 0) !== 10000) return null;
      // Assign leftover centavos to the largest fractional remainders.
      const products = values.map((v) => v * amount);
      values = products.map((p) => Math.floor(p / 10000));
      const left = amount - values.reduce((sum, v) => sum + v, 0);
      const order = ids.map((_, i) => i).sort((a, b) => (products[b] % 10000) - (products[a] % 10000));
      for (let i = 0; i < left; i++) values[order[i]]++;
    }
  } else return null;
  if (values.reduce((sum, v) => sum + v, 0) !== amount) return null;
  return { mode, splits: Object.fromEntries(ids.map((id, i) => [id, values[i] / 100])) };
}

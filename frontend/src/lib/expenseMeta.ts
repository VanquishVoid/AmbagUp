/**
 * Shared metadata helpers for AmbagUp high-demand features:
 * - Expense Categories & auto-classification
 * - Multi-Currency Travel Converter -> PHP
 * - Payment Due Dates & Overdue Badges
 * - Budget Goal Burn Alerts (80% / 100%)
 */

export type ExpenseCategory =
  | "Food & Drinks"
  | "Stay & Lodging"
  | "Transpo & Gas"
  | "Activities"
  | "Class & Printing"
  | "Other";

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  "Food & Drinks",
  "Stay & Lodging",
  "Transpo & Gas",
  "Activities",
  "Class & Printing",
  "Other",
];

export const CATEGORY_COLORS: Record<ExpenseCategory, string> = {
  "Food & Drinks": "#f97316",
  "Stay & Lodging": "#3b82f6",
  "Transpo & Gas": "#06b6d4",
  Activities: "#a855f7",
  "Class & Printing": "#10b981",
  Other: "#64748b",
};

export function inferExpenseCategory(title: string, explicit?: string | null): ExpenseCategory {
  if (explicit && (EXPENSE_CATEGORIES as string[]).includes(explicit)) {
    return explicit as ExpenseCategory;
  }
  const lower = (title || "").toLowerCase();
  if (/(food|samgyup|dinner|lunch|breakfast|coffee|cafe|drink|ramen|grill|pizza|snack|jollibee|milk tea|bar|buffet|grocer)/i.test(lower)) {
    return "Food & Drinks";
  }
  if (/(hotel|resort|airbnb|stay|transient|room|villa|hostel|camp|cabin|night)/i.test(lower)) {
    return "Stay & Lodging";
  }
  if (/(van|bus|gas|fuel|grab|taxi|ferry|flight|ticket|toll|parking|boat|jeep|transpo)/i.test(lower)) {
    return "Transpo & Gas";
  }
  if (/(island|surf|tour|ride|park|karaoke|ktv|ticket|entrance|dive|snorkel|hike|guide|concert)/i.test(lower)) {
    return "Activities";
  }
  if (/(print|thesis|shirt|class|org|photocopy|book|project|supplies|lab|grad)/i.test(lower)) {
    return "Class & Printing";
  }
  return "Other";
}

export interface CurrencyOption {
  code: string;
  symbol: string;
  label: string;
  rateToPhp: number; // Approximate PHP per 1 unit of foreign currency
}

export const TRAVEL_CURRENCIES: CurrencyOption[] = [
  { code: "PHP", symbol: "₱", label: "PHP — Philippine Peso", rateToPhp: 1 },
  { code: "USD", symbol: "$", label: "USD — US Dollar", rateToPhp: 58.5 },
  { code: "JPY", symbol: "¥", label: "JPY — Japanese Yen", rateToPhp: 0.38 },
  { code: "KRW", symbol: "₩", label: "KRW — Korean Won", rateToPhp: 0.041 },
  { code: "THB", symbol: "฿", label: "THB — Thai Baht", rateToPhp: 1.7 },
  { code: "SGD", symbol: "S$", label: "SGD — Singapore Dollar", rateToPhp: 43.8 },
  { code: "TWD", symbol: "NT$", label: "TWD — Taiwan Dollar", rateToPhp: 1.82 },
  { code: "HKD", symbol: "HK$", label: "HKD — Hong Kong Dollar", rateToPhp: 7.5 },
  { code: "EUR", symbol: "€", label: "EUR — Euro", rateToPhp: 62.5 },
];

export function convertToPhp(amount: number, currencyCode: string): number {
  const found = TRAVEL_CURRENCIES.find((c) => c.code === currencyCode);
  const rate = found ? found.rateToPhp : 1;
  return Math.round((amount * rate + Number.EPSILON) * 100) / 100;
}

export interface DueStatus {
  label: string;
  tone: "overdue" | "soon" | "upcoming";
}

export function getDueStatus(dueDate?: string | null): DueStatus | null {
  if (!dueDate) return null;
  const parsed = new Date(dueDate.length === 10 ? `${dueDate}T23:59:59` : dueDate);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const diffDays = Math.ceil((parsed.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return { label: `Overdue ${Math.abs(diffDays)}d`, tone: "overdue" };
  }
  if (diffDays === 0) {
    return { label: "Due today", tone: "soon" };
  }
  if (diffDays <= 3) {
    return { label: `Due in ${diffDays}d`, tone: "soon" };
  }
  return { label: `Due ${parsed.toLocaleDateString("en-PH", { month: "short", day: "numeric" })}`, tone: "upcoming" };
}

export interface BudgetBurnStatus {
  pct: number;
  level: "ok" | "warning" | "exceeded";
  message: string;
}

export function getBudgetBurnStatus(spentPhp: number, goalPhp: number): BudgetBurnStatus | null {
  if (!goalPhp || goalPhp <= 0) return null;
  const pct = Math.round((spentPhp / goalPhp) * 100);
  if (pct >= 100) {
    return {
      pct,
      level: "exceeded",
      message: `Budget goal reached (${pct}%) — ₱${spentPhp.toLocaleString("en-PH")} / ₱${goalPhp.toLocaleString("en-PH")}`,
    };
  }
  if (pct >= 80) {
    return {
      pct,
      level: "warning",
      message: `Approaching budget goal (${pct}%) — ₱${(goalPhp - spentPhp).toLocaleString("en-PH")} left`,
    };
  }
  return {
    pct,
    level: "ok",
    message: `${pct}% of ₱${goalPhp.toLocaleString("en-PH")} budget used`,
  };
}

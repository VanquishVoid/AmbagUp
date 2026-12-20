import { Request, Response } from "express";
import { supabaseAdmin } from "../lib/supabase";
import { userRepository } from "../repositories/userRepository";
import { verifySessionToken } from "../utils/authCrypto";

type Expense = {
  id: string;
  total_amount: number;
  paid_by: string | null;
  splits: unknown;
};
type Payment = { expense_id: string | null; user_id: string; amount: number; status: string };

function cents(value: unknown) {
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
    if (["pending", "rejected"].includes(payment.status)) continue;
    const expense = payment.expense_id && byId.get(payment.expense_id);
    if (!expense || payment.status !== "verified" || payment.user_id === expense.paid_by) return null;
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

// PostgREST can cap result sets. Refuse partial totals.
function complete<T>(result: { error: unknown; data: T[] | null; count: number | null }) {
  if (result.error || !result.data || result.count !== result.data.length) throw Error("Incomplete query");
  return result.data;
}

function byRoom<T extends { room_id: string }>(rows: T[]) {
  const index = new Map<string, T[]>();
  for (const row of rows) {
    const list = index.get(row.room_id);
    if (list) list.push(row);
    else index.set(row.room_id, [row]);
  }
  return index;
}

export default async function dashboard(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  try {
    const header = req.get("Authorization");
    const session = header?.startsWith("Bearer ") && verifySessionToken(header.slice(7));
    const user = session && await userRepository.findByEmail(session.email);
    if (!session || !user || user.id !== session.sub) {
      res.status(401).json({ error: "Sign in to view your groups." });
      return;
    }
    const db = supabaseAdmin;
    const profile = {
      id: user.id,
      name: user.name,
      email: user.email,
      avatarColor: user.avatarColor,
      avatarUrl: user.avatarUrl ?? null,
      provider: user.provider,
      createdAt: user.createdAt,
    };
    const empty = { name: user.name, profile, groups: [] };
    if (!db) {
      res.json(empty);
      return;
    }
    const exact = { count: "exact" } as const;
    const memberships = complete(await db.from("room_members").select("room_id,role", exact).eq("user_id", user.id));
    const roleByRoom = new Map(memberships.map(row => [row.room_id, row.role]));
    const ids = memberships.map(row => row.room_id);
    if (!ids.length) {
      res.json(empty);
      return;
    }
    const [rooms, members, expenses, payments] = await Promise.all([
      db.from("rooms").select("id,name,biome,invite_code,target_amount", exact).in("id", ids).order("updated_at", { ascending: false }).then(complete),
      db.from("room_members").select("room_id", exact).in("room_id", ids).then(complete),
      db.from("expenses").select("id,room_id,title,total_amount,splits,paid_by,created_by,expense_date,created_at", exact).in("room_id", ids).order("created_at", { ascending: false }).then(complete),
      db.from("payments").select("room_id,expense_id,user_id,amount,status", exact).in("room_id", ids).then(complete),
    ]);
    const roomExpenses = byRoom(expenses);
    const roomMembers = byRoom(members);
    const roomPayments = byRoom(payments);
    res.json({ name: user.name, profile, groups: rooms.map(room => {
      const entries = roomExpenses.get(room.id) ?? [];
      const userRole = roleByRoom.get(room.id) ?? "member";
      const isManager = userRole === "owner" || userRole === "treasurer";
      return {
        id: room.id,
        name: room.name,
        biome: room.biome,
        inviteCode: room.invite_code ?? null,
        targetAmount: Number(room.target_amount ?? 0),
        members: roomMembers.get(room.id)?.length ?? 0,
        balance: balance(user.id, entries, roomPayments.get(room.id) ?? []),
        expenses: entries.map(item => ({
          id: item.id,
          title: item.title,
          amount: Number(item.total_amount),
          date: item.expense_date || item.created_at,
          mine: item.paid_by === user.id,
          canEdit: isManager || item.paid_by === user.id || item.created_by === user.id,
        })),
      };
    }) });
  } catch {
    res.status(503).json({ error: "Could not load your groups. Please retry." });
  }
}

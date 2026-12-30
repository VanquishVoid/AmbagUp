import { Request, Response } from "express";
import { randomUUID } from "node:crypto";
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

async function account(req: Request) {
  const header = req.get("Authorization");
  const session = header?.startsWith("Bearer ") && verifySessionToken(header.slice(7));
  const user = session && await userRepository.findByEmail(session.email);
  return session && user && user.id === session.sub ? user : null;
}

const localGroups = new Map<string, Array<{ id: string; name: string; biome: string; target_amount: number }>>();

export async function createGroup(req: Request, res: Response) {
  res.set("Cache-Control", "no-store");
  try {
    const user = await account(req);
    if (!user) {
      res.status(401).json({ error: "Sign in again to create a group." });
      return;
    }
    const { name, biome, target_amount: goal } = req.body ?? {};
    if (typeof name !== "string" || !name.trim() || name.trim().length > 60 ||
        !["beach", "foodtrip", "class"].includes(biome) ||
        !Number.isFinite(cents(goal)) || goal > 999999999) {
      res.status(400).json({ error: "Enter a name, cover and valid peso goal." });
      return;
    }
    const room = { id: "rm_" + randomUUID().replace(/-/g, ""), name: name.trim(), biome, target_amount: goal };
    const db = supabaseAdmin;
    if (db) {
      const saved = await db.from("rooms").insert({ ...room, created_by: user.id });
      if (saved.error) throw saved.error;
      const membership = { room_id: room.id, user_id: user.id };
      const added = await db.from("room_members").insert({ ...membership, role: "owner" });
      if (added.error) {
        // Some schemas create the membership via a trigger. Check before compensating.
        const existing = await db.from("room_members").select("id").match(membership).limit(1);
        if (existing.error) throw existing.error;
        if (!existing.data.length) {
          const fallback = added.error.code === "23514" ? await db.from("room_members").insert(membership) : added;
          if (fallback.error) {
            await db.from("rooms").delete().match({ id: room.id, created_by: user.id });
            throw fallback.error;
          }
        }
      }
    } else {
      localGroups.set(user.id, [room, ...(localGroups.get(user.id) ?? [])]);
    }
    res.status(201).json({ group: { ...room, members: 1, balance: 0, expenses: [] } });
  } catch {
    res.status(503).json({ error: "Couldn’t save the group. Refresh your groups before retrying." });
  }
}

export default async function dashboard(req: Request, res: Response) {
  res.set("Cache-Control", "private, no-store");
  try {
    const user = await account(req);
    if (!user) {
      res.status(401).json({ error: "Sign in to view your groups." });
      return;
    }
    const db = supabaseAdmin;
    const empty = { name: user.name, groups: [] };
    if (!db) {
      res.json({ name: user.name, groups: (localGroups.get(user.id) ?? []).map(room =>
        ({ ...room, members: 1, balance: 0, expenses: [] })) });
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
      db.from("rooms").select("id,name,biome,target_amount,invite_code", exact).in("id", ids).order("updated_at", { ascending: false }).then(complete),
      db.from("room_members").select("room_id", exact).in("room_id", ids).then(complete),
      db.from("expenses").select("id,room_id,title,total_amount,splits,paid_by,created_by,expense_date,created_at", exact).in("room_id", ids).order("created_at", { ascending: false }).then(complete),
      db.from("payments").select("room_id,expense_id,user_id,amount,status", exact).in("room_id", ids).then(complete),
    ]);
    const roomExpenses = byRoom(expenses);
    const roomMembers = byRoom(members);
    const roomPayments = byRoom(payments);
    res.json({ name: user.name, groups: rooms.map(room => {
      const entries = roomExpenses.get(room.id) ?? [];
      const userRole = roleByRoom.get(room.id) ?? "member";
      const isManager = userRole === "owner" || userRole === "treasurer";
      return {
        id: room.id, name: room.name, biome: room.biome, target_amount: room.target_amount, inviteCode: room.invite_code,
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

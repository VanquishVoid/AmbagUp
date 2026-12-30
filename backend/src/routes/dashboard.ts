import { groupParams, newGroup } from "../services/group";
import { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "../lib/supabase";
import { userRepository } from "../repositories/userRepository";
import { verifySessionToken } from "../utils/authCrypto";

import { balance, cents } from "../services/balance";
export { balance };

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
    const db = supabaseAdmin;
    if (db) {
      const {data, error} = await db.rpc("create_group", groupParams(user.id,name,biome,goal));
      if (error || !data) throw new Error("GROUP_CREATE_FAILED");
      res.status(201).json({ group: newGroup(data) });
      return;
    }
    const room = { id: "rm_" + randomUUID().replace(/-/g, ""), name: name.trim(), biome, target_amount: goal };
    localGroups.set(user.id, [room, ...(localGroups.get(user.id) ?? [])]);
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
    const empty = { name: user.name, userId:user.id, live:true, groups: [] };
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
      db.from("expenses").select("id,room_id,title,total_amount,splits,revision,paid_by,created_by,expense_date,created_at", exact).in("room_id", ids).order("created_at", { ascending: false }).then(complete),
      db.from("payments").select("room_id,expense_id,user_id,amount,status", exact).in("room_id", ids).then(complete),
    ]);
    const roomExpenses = byRoom(expenses);
    const roomMembers = byRoom(members);
    const roomPayments = byRoom(payments);
    res.json({ live:true, userId:user.id, name: user.name, groups: rooms.map(room => {
      const entries = roomExpenses.get(room.id) ?? [];
      const userRole = roleByRoom.get(room.id) ?? "member";
      const isManager = userRole === "owner" || userRole === "treasurer";
      const locked = new Set((roomPayments.get(room.id) ?? []).filter(p => p.status !== "rejected").map(p => p.expense_id));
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
          edit: item.paid_by === user.id && !locked.has(item.id) ? { revision: item.revision, shares: item.splits } : undefined,
        })),
      };
    }) });
  } catch {
    res.status(503).json({ error: "Could not load your groups. Please retry." });
  }
}

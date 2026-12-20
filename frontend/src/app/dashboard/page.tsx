"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ArrowRight, Plus, Search, Moon, Sun, LogOut, X, LayoutGrid, ReceiptText, Users, Eye, EyeOff, ScanLine, MessageSquareText, ShieldCheck, BarChart3, Copy, Check, Pencil, Trash2 } from "lucide-react";
import Wordmark from "@/components/Wordmark";
import ReceiptScanModal, { ConfirmedExpensePayload } from "@/components/ReceiptScanModal";
import GroupAiChatPanel from "@/components/GroupAiChatPanel";
import RepaymentsPanel from "@/components/RepaymentsPanel";
import GroupSummaryPanel from "@/components/GroupSummaryPanel";
import "@/components/landing.css";
import "./dashboard.css";

type Expense = { id?: string; title: string; amount: number; date: string; mine?: boolean; canEdit?: boolean };
type Group = { id: string; name: string; biome: string; inviteCode?: string | null; targetAmount?: number; members: number; balance: number | null; expenses: Expense[] };
type Profile = { id: string; name: string; email: string; avatarColor: string; avatarUrl?: string | null; provider: string; createdAt?: string };
type Account = { name: string; profile?: Profile; groups: Group[] };

const PROFILE_COLORS = [
  { label: "Lime", value: "#ceff00" },
  { label: "Sky", value: "#38bdf8" },
  { label: "Gold", value: "#fbbf24" },
  { label: "Mint", value: "#4ade80" },
  { label: "Pink", value: "#f472b6" },
  { label: "Violet", value: "#a78bfa" },
  { label: "Orange", value: "#fb923c" },
];

const PROVIDER_BADGE: Record<string, string> = {
  google: "Google",
  discord: "Discord",
  facebook: "Facebook",
  local: "Email & Password",
};

const sample: Account = {
  name: "Jules",
  profile: {
    id: "demo-jules",
    name: "Jules",
    email: "jules@ambagup.demo",
    avatarColor: "#ceff00",
    avatarUrl: null,
    provider: "local",
    createdAt: "2026-12-01T00:00:00Z",
  },
  groups: [
  { id: "cebu", name: "Cebu weekend", biome: "beach", members: 4, balance: -840, expenses: [
    { id: "demo-1", title: "Island hopping", amount: 2400, date: "2026-12-17", canEdit: true },
    { id: "demo-2", title: "Food & drinks", amount: 4560, date: "2026-12-16", canEdit: true },
    { id: "demo-3", title: "Van rental", amount: 3200, date: "2026-12-15", mine: true, canEdit: true },
    { id: "demo-4", title: "Villa stay", amount: 6000, date: "2026-12-14", canEdit: true },
  ] },
  { id: "dinner", name: "Friday dinner", biome: "foodtrip", members: 5, balance: 1200, expenses: [
    { id: "demo-5", title: "Dinner at Manam", amount: 1500, date: "2026-12-11", mine: true, canEdit: true },
  ] },
  { id: "class", name: "Class fund", biome: "class", members: 28, balance: 0, expenses: [] },
] };

const tabs = ["Overview", "Groups", "Chat", "Activity"];
const icons = [LayoutGrid, Users, MessageSquareText, ReceiptText];
const status = (n: number | null) => n === null ? "Needs review" : n < 0 ? "You owe" : n > 0 ? "You're owed" : "Settled";
const money = (n: number) => "₱" + Math.abs(n).toLocaleString("en-PH", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

function logout() {
  localStorage.removeItem("ambagup_token");
  localStorage.removeItem("ambagup_user");
  window.location.assign("/");
}

export default function Dashboard() {
  const [account, setAccount] = useState<Account>();
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState("");
  const [dark, setDark] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [group, setGroup] = useState<Group>();
  const [chatGroupId, setChatGroupId] = useState<string>("");
  const [roomTab, setRoomTab] = useState<"expenses" | "repayments" | "summary">("expenses");
  const [scanModal, setScanModal] = useState<{ open: boolean; mode: "scan" | "manual"; roomId?: string; roomName?: string }>({ open: false, mode: "scan" });
  const [newGroupMode, setNewGroupMode] = useState<"create" | "join">("create");
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupGoal, setNewGroupGoal] = useState("");
  const [newGroupBiome, setNewGroupBiome] = useState<"beach" | "camp" | "foodtrip" | "class">("beach");
  const [joinCode, setJoinCode] = useState("");
  const [newGroupBusy, setNewGroupBusy] = useState(false);
  const [newGroupError, setNewGroupError] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const [editingExpense, setEditingExpense] = useState<{ id: string; title: string; amount: string; date: string } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expenseBusy, setExpenseBusy] = useState(false);
  const [expenseActionError, setExpenseActionError] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileColor, setProfileColor] = useState("#ceff00");
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileSaved, setProfileSaved] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const createDialog = useRef<HTMLDialogElement>(null);
  const profileDialog = useRef<HTMLDialogElement>(null);

  async function refreshDashboard(selectedGroupId?: string) {
    const token = localStorage.getItem("ambagup_token");
    if (!token) return null;
    const response = await fetch("/api/dashboard", {
      headers: { Authorization: "Bearer " + token },
    });
    if (response.ok) {
      const next: Account = await response.json();
      setAccount(next);
      if (selectedGroupId) {
        const updated = next.groups.find(g => g.id === selectedGroupId);
        if (updated) setGroup(updated);
        return updated ?? null;
      }
    }
    return null;
  }

  function openNewGroupDialog(mode: "create" | "join" = "create") {
    setNewGroupMode(mode);
    setNewGroupError("");
    createDialog.current?.showModal();
  }

  function openProfileDialog() {
    let cachedUser: Partial<Profile> | null = null;
    try {
      const raw = localStorage.getItem("ambagup_user");
      if (raw) cachedUser = JSON.parse(raw);
    } catch {}
    const currentName = account?.profile?.name || cachedUser?.name || account?.name || "";
    const currentColor = account?.profile?.avatarColor || cachedUser?.avatarColor || "#ceff00";
    setProfileName(currentName);
    setProfileColor(currentColor);
    setProfileError("");
    setProfileSaved("");
    profileDialog.current?.showModal();
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (profileBusy) return;
    const cleanName = profileName.trim().slice(0, 40);
    if (!cleanName) {
      setProfileError("Display name cannot be empty.");
      return;
    }
    setProfileError("");
    setProfileSaved("");

    if (demo) {
      setAccount(prev =>
        prev
          ? {
              ...prev,
              name: cleanName,
              profile: prev.profile
                ? { ...prev.profile, name: cleanName, avatarColor: profileColor }
                : undefined,
            }
          : prev
      );
      setProfileSaved("Profile updated (demo mode).");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setProfileError("Your session expired. Please sign in again.");
      return;
    }

    setProfileBusy(true);
    try {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ name: cleanName, avatarColor: profileColor }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.user) {
        setProfileError(data?.error || "Could not update profile. Please try again.");
        return;
      }
      if (data.token) localStorage.setItem("ambagup_token", data.token);
      localStorage.setItem("ambagup_user", JSON.stringify(data.user));
      setAccount(prev =>
        prev
          ? {
              ...prev,
              name: data.user.name,
              profile: {
                id: data.user.id,
                name: data.user.name,
                email: data.user.email,
                avatarColor: data.user.avatarColor,
                avatarUrl: data.user.avatarUrl ?? null,
                provider: data.user.provider,
                createdAt: data.user.createdAt,
              },
            }
          : prev
      );
      setProfileSaved("Profile saved!");
    } catch {
      setProfileError("Network error while saving profile.");
    } finally {
      setProfileBusy(false);
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (newGroupBusy) return;
    const trimmed = newGroupName.trim();
    const parsedGoal = newGroupGoal.trim() ? Number(newGroupGoal) : 0;
    if (!trimmed) {
      setNewGroupError("Please enter a group name.");
      return;
    }
    if (!Number.isFinite(parsedGoal) || parsedGoal < 0) {
      setNewGroupError("Goal amount must be 0 or higher.");
      return;
    }

    if (demo) {
      const localGroup: Group = {
        id: "demo-" + Date.now(),
        name: trimmed,
        biome: newGroupBiome,
        inviteCode: "DEMO99",
        targetAmount: parsedGoal,
        members: 1,
        balance: 0,
        expenses: [],
      };
      setAccount(prev => prev ? { ...prev, groups: [localGroup, ...prev.groups] } : prev);
      setNewGroupName("");
      setNewGroupGoal("");
      createDialog.current?.close();
      open(localGroup);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setNewGroupError("Your session expired. Please sign in again.");
      return;
    }

    setNewGroupBusy(true);
    setNewGroupError("");
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({
          name: trimmed,
          targetAmount: parsedGoal,
          biome: newGroupBiome,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data.room) {
        setNewGroupError(data?.error?.message || "Could not create the group. Please try again.");
        return;
      }
      setNewGroupName("");
      setNewGroupGoal("");
      createDialog.current?.close();
      const created = await refreshDashboard(data.room.id);
      open(created ?? data.room);
    } catch {
      setNewGroupError("Network error while creating group. Please try again.");
    } finally {
      setNewGroupBusy(false);
    }
  }

  async function handleJoinGroup(e: React.FormEvent) {
    e.preventDefault();
    if (newGroupBusy) return;
    const code = joinCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(code)) {
      setNewGroupError("Enter a valid invite code (letters & numbers).");
      return;
    }
    if (demo) {
      setNewGroupError("Sign in to join real groups with an invite code.");
      return;
    }
    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setNewGroupError("Your session expired. Please sign in again.");
      return;
    }

    setNewGroupBusy(true);
    setNewGroupError("");
    try {
      const res = await fetch("/api/rooms/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ inviteCode: code }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success || !data.room) {
        setNewGroupError(data?.error?.message || "Could not join group with that code.");
        return;
      }
      setJoinCode("");
      createDialog.current?.close();
      const joined = await refreshDashboard(data.room.id);
      if (joined) open(joined);
    } catch {
      setNewGroupError("Network error while joining group. Please try again.");
    } finally {
      setNewGroupBusy(false);
    }
  }

  async function handleConfirmExpense(payload: ConfirmedExpensePayload) {
    if (demo) {
      const nextExpense: Expense = {
        id: "demo-" + Date.now(),
        title: payload.title,
        amount: payload.totalAmount,
        date: payload.date,
        mine: true,
        canEdit: true,
      };
      setAccount(prev => {
        if (!prev) return prev;
        const groups = prev.groups.map(g =>
          g.id === payload.roomId ? { ...g, expenses: [nextExpense, ...g.expenses] } : g
        );
        const updated = groups.find(g => g.id === payload.roomId);
        if (updated) setGroup(updated);
        return { ...prev, groups };
      });
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) throw new Error("Your session expired. Please sign in again.");

    const response = await fetch("/api/expenses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        roomId: payload.roomId,
        title: payload.title,
        totalAmount: payload.totalAmount,
        date: payload.date,
      }),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.success) {
      throw new Error(data?.error?.message || "Could not save the expense. Please try again.");
    }

    await refreshDashboard(payload.roomId);
  }

  async function handleSaveExpenseEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingExpense || !group || expenseBusy) return;
    const cleanTitle = editingExpense.title.trim();
    const numericAmount = Number(editingExpense.amount);
    if (!cleanTitle) {
      setExpenseActionError("Expense title cannot be empty.");
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setExpenseActionError("Expense amount must be greater than 0.");
      return;
    }
    const rounded = Math.round((numericAmount + Number.EPSILON) * 100) / 100;
    setExpenseActionError("");

    if (demo) {
      setAccount(prev => {
        if (!prev) return prev;
        const groups = prev.groups.map(g =>
          g.id === group.id
            ? {
                ...g,
                expenses: g.expenses.map(ex =>
                  ex.id === editingExpense.id
                    ? { ...ex, title: cleanTitle, amount: rounded, date: editingExpense.date || ex.date }
                    : ex
                ),
              }
            : g
        );
        const updated = groups.find(g => g.id === group.id);
        if (updated) setGroup(updated);
        return { ...prev, groups };
      });
      setEditingExpense(null);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setExpenseActionError("Your session expired. Please sign in again.");
      return;
    }

    setExpenseBusy(true);
    try {
      const res = await fetch(`/api/expenses/${encodeURIComponent(editingExpense.id)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({
          title: cleanTitle,
          totalAmount: rounded,
          date: editingExpense.date || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setExpenseActionError(data?.error?.message || "Could not update expense.");
        return;
      }
      setEditingExpense(null);
      await refreshDashboard(group.id);
    } catch {
      setExpenseActionError("Network error while updating expense.");
    } finally {
      setExpenseBusy(false);
    }
  }

  async function handleDeleteExpense(expenseId: string) {
    if (!group || expenseBusy) return;
    setExpenseActionError("");

    if (demo) {
      setAccount(prev => {
        if (!prev) return prev;
        const groups = prev.groups.map(g =>
          g.id === group.id
            ? { ...g, expenses: g.expenses.filter(ex => ex.id !== expenseId) }
            : g
        );
        const updated = groups.find(g => g.id === group.id);
        if (updated) setGroup(updated);
        return { ...prev, groups };
      });
      setConfirmDeleteId(null);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      setExpenseActionError("Your session expired. Please sign in again.");
      return;
    }

    setExpenseBusy(true);
    try {
      const res = await fetch(`/api/expenses/${encodeURIComponent(expenseId)}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + token },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setExpenseActionError(data?.error?.message || "Could not delete expense.");
        return;
      }
      setConfirmDeleteId(null);
      if (editingExpense?.id === expenseId) setEditingExpense(null);
      await refreshDashboard(group.id);
    } catch {
      setExpenseActionError("Network error while deleting expense.");
    } finally {
      setExpenseBusy(false);
    }
  }

  useEffect(() => {
    setDark(localStorage.getItem("ambagup_theme") === "dark");
    setHidden(localStorage.getItem("ambagup_private") === "yes");
    if (new URLSearchParams(location.search).get("demo") === "1") {
      setDemo(true);
      setAccount(sample);
      return;
    }
    const token = localStorage.getItem("ambagup_token");
    const signIn = "Sign in to see your groups.";
    if (!token) return setError(signIn);
    const controller = new AbortController();
    Promise.all([
      fetch("/api/dashboard", {
        headers: { Authorization: "Bearer " + token }, signal: controller.signal,
      }),
      fetch("/api/auth/me", {
        headers: { Authorization: "Bearer " + token }, signal: controller.signal,
      }).catch(() => null),
    ]).then(async ([dashRes, meRes]) => {
      if (dashRes.status === 401) {
        localStorage.removeItem("ambagup_token");
        localStorage.removeItem("ambagup_user");
        setError(signIn);
        return;
      }
      if (!dashRes.ok) throw Error();
      const dashData: Account = await dashRes.json();
      if (meRes && meRes.ok) {
        const meData = await meRes.json().catch(() => null);
        if (meData?.user) {
          dashData.profile = meData.user;
          localStorage.setItem("ambagup_user", JSON.stringify(meData.user));
        }
      }
      setAccount(dashData);
    }).catch(() => {
      if (!controller.signal.aborted) setError("We couldn’t load your groups.");
    });
    return () => controller.abort();
  }, []);

  const activity = useMemo(() => (account?.groups ?? []).flatMap(g =>
    g.expenses.map(item => ({ ...item, group: g, time: Date.parse(item.date) })))
    .sort((a, b) => b.time - a.time), [account]);
  const root = "dash" + (dark ? " night" : "");
  if (!account) return <main className={root}><div className="gate">
    <a href="/"><Wordmark /></a><h1>{error || "Loading…"}</h1>
    {error && <><a className="action" href={error.startsWith("Sign") ? "/?login=1" : "/dashboard"}>{error.startsWith("Sign") ? "Sign in" : "Retry"} <ArrowRight /></a>
      <a href="/dashboard?demo=1">Explore sample dashboard</a></>}
  </div></main>;

  const { groups, name, profile } = account;
  const avatarBg = profile?.avatarColor || undefined;
  const avatarInitial = (profile?.name || name || "A").slice(0, 1).toUpperCase();
  const display = (n: number) => hidden ? "₱•••" : money(n);
  const uncertain = groups.some(g => g.balance === null);
  const totals = [-1, 1].map(direction => {
    const matching = groups.filter(g => (g.balance ?? 0) * direction > 0);
    const cents = matching.reduce((sum, g) => sum + Math.round(Math.abs(g.balance ?? 0) * 100), 0);
    return { amount: cents / 100, count: matching.length };
  });
  const filtered = groups.filter(g => (filter === "All" || status(g.balance) === filter)
    && g.name.toLowerCase().includes(query.trim().toLowerCase()));
  const navigate = (next: number, selected = "All") => {
    setTab(next);
    setFilter(selected);
    setQuery("");
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const privacy = <button className="privacy" aria-label={hidden ? "Show amounts" : "Hide amounts"} onClick={() => {
    localStorage.setItem("ambagup_private", hidden ? "no" : "yes");
    setHidden(!hidden);
  }}>{hidden ? <EyeOff /> : <Eye />}</button>;
  const open = (g: Group) => {
    setGroup(g);
    setRoomTab("expenses");
    setCopiedCode(false);
    setEditingExpense(null);
    setConfirmDeleteId(null);
    setExpenseActionError("");
    dialog.current?.showModal();
  };
  const openGroupChat = (g: Group) => {
    setChatGroupId(g.id);
    dialog.current?.close();
    navigate(2);
  };
  const activeChatGroup = groups.find(g => g.id === chatGroupId) ?? groups[0];
  const nav = <nav aria-label="Dashboard">{tabs.map((label, i) => {
    const Icon = icons[i];
    return <button key={label} aria-current={tab === i ? "page" : undefined} onClick={() => {
      navigate(i);
    }}><Icon />{label}</button>;
  })}</nav>;
  const entries = (items: Expense[], allowManage = false) => items.map((item, i) => {
    const owner = "group" in item ? item.group as Group : null;
    const key = item.id || String(i);
    const isEditing = allowManage && item.id && editingExpense?.id === item.id;
    const isConfirmingDel = allowManage && item.id && confirmDeleteId === item.id;
    const canManage = allowManage && Boolean(item.id) && (demo || item.canEdit !== false);

    if (isEditing && editingExpense) {
      return (
        <form className="entry-edit-form" key={key} onSubmit={handleSaveExpenseEdit}>
          <div className="entry-edit-grid">
            <input
              type="text"
              required
              maxLength={160}
              aria-label="Expense title"
              placeholder="Expense title"
              value={editingExpense.title}
              onChange={e => setEditingExpense({ ...editingExpense, title: e.target.value })}
            />
            <input
              type="number"
              required
              min="0.01"
              step="0.01"
              aria-label="Expense amount"
              placeholder="Amount (₱)"
              value={editingExpense.amount}
              onChange={e => setEditingExpense({ ...editingExpense, amount: e.target.value })}
            />
            <input
              type="date"
              aria-label="Expense date"
              value={editingExpense.date}
              onChange={e => setEditingExpense({ ...editingExpense, date: e.target.value })}
            />
          </div>
          <div className="entry-edit-actions">
            <button type="submit" className="entry-save-btn" disabled={expenseBusy}>
              <Check size={14} /> {expenseBusy ? "Saving…" : "Save"}
            </button>
            <button
              type="button"
              className="entry-cancel-btn"
              disabled={expenseBusy}
              onClick={() => { setEditingExpense(null); setExpenseActionError(""); }}
            >
              Cancel
            </button>
          </div>
        </form>
      );
    }

    const body = <><span className="dash-paper"><ReceiptText /></span>
      <span className="desc">{item.title}<small>{owner ? owner.name + " · " : ""}{new Date(item.date).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}</small></span>
      <b>{display(item.amount)}{item.mine && <small>You paid</small>}</b></>;

    if (owner) {
      return <button className="entry" key={key} onClick={() => open(owner)}>{body}</button>;
    }

    return (
      <div className="entry" key={key}>
        {body}
        {canManage && item.id && (
          <div className="entry-actions">
            {isConfirmingDel ? (
              <>
                <button
                  type="button"
                  className="entry-del-confirm"
                  disabled={expenseBusy}
                  onClick={() => handleDeleteExpense(item.id!)}
                >
                  {expenseBusy ? "…" : "Delete"}
                </button>
                <button
                  type="button"
                  className="entry-cancel-btn"
                  disabled={expenseBusy}
                  onClick={() => setConfirmDeleteId(null)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="entry-icon-btn"
                  aria-label={`Edit ${item.title}`}
                  title="Edit expense"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setExpenseActionError("");
                    setEditingExpense({
                      id: item.id!,
                      title: item.title,
                      amount: String(item.amount),
                      date: item.date.slice(0, 10),
                    });
                  }}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="entry-icon-btn danger"
                  aria-label={`Delete ${item.title}`}
                  title="Delete expense"
                  onClick={() => {
                    setEditingExpense(null);
                    setExpenseActionError("");
                    setConfirmDeleteId(item.id!);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        )}
      </div>
    );
  });

  return <main className={root}>
    <header><div className="wrap">
      <a href="/" aria-label="AmbagUp home"><Wordmark /></a>{nav}
      <button aria-label="Switch theme" onClick={() => {
        localStorage.setItem("ambagup_theme", dark ? "light" : "dark"); setDark(!dark);
      }}>{dark ? <Sun /> : <Moon />}</button>
      <button
        type="button"
        className="initial"
        aria-label="Open profile"
        title="Profile & settings"
        style={avatarBg ? { background: avatarBg } : undefined}
        onClick={openProfileDialog}
      >
        {profile?.avatarUrl ? (
          <img src={profile.avatarUrl} alt={name} className="initial-img" />
        ) : (
          avatarInitial
        )}
      </button>
      {demo ? <a className="exit" href="/">Exit demo</a> : <button aria-label="Sign out" onClick={logout}><LogOut /></button>}
    </div></header>
    <div className="wrap board" key={tab}>
      <div className="hello"><div>
        <small>{demo ? "Sample dashboard" : "My dashboard"} &nbsp; / &nbsp; PHP</small>
        <h1>{tab === 0 ? "Hi, " + name.split(" ")[0] + "." : tabs[tab]}</h1>
      </div>{tab !== 0 && privacy}<button type="button" onClick={() => openNewGroupDialog("create")} className="action"><Plus />New group</button></div>
      {tab === 0 && <>
        <section className="foil" aria-label="Group balances">
          <svg className="engrave" viewBox="0 0 1100 240" preserveAspectRatio="none" aria-hidden="true">
            {Array.from({length: 60}, (_, i) => <path key={i} d={"M-10 " + (120 + i*3) + " C300 " + (480-i*6) + " 490 " + (-180+i*7) + " 740 " + (60+i*4) + " S1000 " + (200-i*6) + " 1120 10"} />)}
          </svg>
          {totals.map(({ amount, count }, i) => <div className="dash-sum" key={i}>
            <span>{i ? <ArrowDownLeft /> : <ArrowUpRight />}{status(i ? 1 : -1)}</span>
            <strong style={{ fontSize: "min(22cqw, " + (145 / display(amount).length) + "cqw, 92px)" }}>
              {uncertain ? "—" : <><em>₱</em>{display(amount).slice(1)}</>}
            </strong>
            {uncertain || count ? <button className="breakdown" onClick={() => navigate(1, status(uncertain ? null : i ? 1 : -1))}>
              {uncertain ? "Needs review" : count + (count === 1 ? " group" : " groups")} <ArrowRight />
            </button> : <small>All clear</small>}
          </div>)}
          <div className="stub"><div className="dash-barcode" /><small>AMBAGUP / PHP</small></div>
          {privacy}
        </section>
        {uncertain && <p>Totals are unavailable until the splits and payments marked for review are confirmed.</p>}
      </>}
      {tab === 2 ? (
        <section className="dash-chat-section" aria-label="Group Chat">
          {groups.length === 0 ? (
            <p>No groups yet. Click <b>+ New group</b> to create one or join with an invite code so you can start chatting.</p>
          ) : (
            <div className="dash-chat-shell">
              <aside className="dash-chat-sidebar" aria-label="Choose a group chat">
                <div className="dash-chat-sidebar-head">Your group chats</div>
                {groups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="dash-chat-group-btn"
                    aria-current={activeChatGroup?.id === g.id ? "true" : undefined}
                    onClick={() => setChatGroupId(g.id)}
                  >
                    <span className={"dash-chat-group-dot " + g.biome} />
                    <span className="dash-chat-group-info">
                      <span>{g.name}</span>
                      <small>{g.members} {g.members === 1 ? "member" : "members"}</small>
                    </span>
                  </button>
                ))}
              </aside>
              <div className="dash-chat-main">
                {activeChatGroup && (
                  <GroupAiChatPanel
                    key={activeChatGroup.id}
                    roomId={activeChatGroup.id}
                    roomName={activeChatGroup.name}
                    demo={demo}
                    fullHeight
                    onConfirmExpense={handleConfirmExpense}
                    onSwitchToManualExpense={() =>
                      setScanModal({
                        open: true,
                        mode: "manual",
                        roomId: activeChatGroup.id,
                        roomName: activeChatGroup.name,
                      })
                    }
                  />
                )}
              </div>
            </div>
          )}
        </section>
      ) : (
      <div className={tab === 0 ? "panels" : "single"}>
        {tab !== 3 && <section>
          <div className="sectionTitle"><h2>{tab ? "Groups" : "Your groups"} <sup>{filtered.length}</sup></h2>
            <label><Search /><input type="search" placeholder="Find a group" aria-label="Find a group" value={query} onChange={e => setQuery(e.target.value)} /></label>
          </div>
          {tab === 1 && <div className="balanceFilters" role="group" aria-label="Balance status">
            {["All", status(-1), status(1), status(0), ...(uncertain ? [status(null)] : [])].map(label =>
              <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
          </div>}
          {filtered.map((g, i) => <button className="groupRow" key={g.id} onClick={() => open(g)}>
            <small>{String(i + 1).padStart(2, "0")}</small>
            <span className={"cover " + g.biome} />
            <span className="desc">{g.name}<small>{g.members} {g.members === 1 ? "member" : "members"}</small></span>
            <b><small className={g.balance === 0 ? "settled" : ""}>{status(g.balance)}</small>{!!g.balance && <mark className={g.balance > 0 ? "gain" : ""}>{display(g.balance)}</mark>}</b>
            <ArrowUpRight />
          </button>)}
          {!filtered.length && <p>{groups.length ? "No matching groups." : "No groups yet. Click + New group to create one or join with an invite code."}</p>}
        </section>}
        {tab !== 1 && <section>
          <div className="sectionTitle"><h2>{tab ? "All expenses" : "Recent activity"}</h2>
            {!tab && activity.length > 0 && <button onClick={() => navigate(3)}>View all <ArrowRight /></button>}
          </div>
          {activity.length ? entries(tab ? activity : activity.slice(0, 4)) : <p>No shared expenses yet.</p>}
        </section>}
      </div>
      )}
    </div>
    <dialog ref={dialog} className="group-room-dialog" aria-labelledby="group-title" onClose={() => setGroup(undefined)} onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
      {group && <article>
        <div className={"cover " + group.biome}><button aria-label="Close" onClick={() => dialog.current?.close()}><X /></button></div>
        <div className="ledger">
          <div className="ledger-meta-row">
            <small>{group.members} {group.members === 1 ? "member" : "members"} {demo && " / Sample group"}</small>
            {group.inviteCode && (
              <button
                type="button"
                className="invite-code-pill"
                onClick={() => {
                  navigator.clipboard?.writeText(group.inviteCode || "").catch(() => {});
                  setCopiedCode(true);
                  window.setTimeout(() => setCopiedCode(false), 1800);
                }}
              >
                {copiedCode ? <Check size={13} /> : <Copy size={13} />}
                {copiedCode ? "Copied " + group.inviteCode : "Code: " + group.inviteCode}
              </button>
            )}
          </div>
          <h2 id="group-title">{group.name}</h2>
          <div className="detail"><span>{status(group.balance)} <b>{!!group.balance && display(group.balance)}</b></span>
            <span>Group spend <b>{display(group.expenses.reduce((s, item) => s + item.amount, 0))}</b></span></div>

          <div className="room-tabs" role="tablist" aria-label="Group Room sections">
            <button type="button" role="tab" aria-selected={roomTab === "expenses"} onClick={() => setRoomTab("expenses")}>
              <ReceiptText size={15} />Expenses
            </button>
            <button type="button" role="tab" aria-selected={roomTab === "repayments"} onClick={() => setRoomTab("repayments")}>
              <ShieldCheck size={15} />Repayments
            </button>
            <button type="button" role="tab" aria-selected={roomTab === "summary"} onClick={() => setRoomTab("summary")}>
              <BarChart3 size={15} />Summary
            </button>
            <button type="button" onClick={() => openGroupChat(group)}>
              <MessageSquareText size={15} />Open Chat
            </button>
          </div>

          {roomTab === "expenses" && (
            <>
              <div className="ledger-actions">
                <button type="button" className="ledger-scan-btn" onClick={() => setScanModal({ open: true, mode: "scan", roomId: group.id, roomName: group.name })}>
                  <ScanLine />Scan Receipt
                </button>
                <button type="button" className="ledger-manual-btn" onClick={() => setScanModal({ open: true, mode: "manual", roomId: group.id, roomName: group.name })}>
                  <Plus />Add expense
                </button>
              </div>
              {expenseActionError && <p className="cg-error" role="alert" style={{ marginTop: 12 }}>{expenseActionError}</p>}
              {group.expenses.length ? <>
                <div className="ledgerHeading">Expenses <span>{group.expenses.length}</span></div>
                {entries(group.expenses, true)}
              </> : <p>No expenses yet.</p>}
            </>
          )}

          {roomTab === "repayments" && (
            <RepaymentsPanel
              roomId={group.id}
              demo={demo}
              onRepaymentUpdated={async () => { await refreshDashboard(group.id); }}
            />
          )}

          {roomTab === "summary" && (
            <GroupSummaryPanel
              roomId={group.id}
              roomName={group.name}
              demo={demo}
              demoExpenses={group.expenses}
            />
          )}
        </div>
      </article>}
    </dialog>
    <dialog ref={createDialog} className="create-group-dialog" aria-labelledby="create-group-title" onClick={e => { if (e.target === createDialog.current) createDialog.current.close(); }}>
      <div className="create-group-body">
        <div className="create-group-head">
          <h2 id="create-group-title">{newGroupMode === "create" ? "New group" : "Join group"}</h2>
          <button type="button" className="create-close" aria-label="Close" onClick={() => createDialog.current?.close()}><X /></button>
        </div>
        <div className="create-mode-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={newGroupMode === "create"} onClick={() => { setNewGroupMode("create"); setNewGroupError(""); }}>Create new</button>
          <button type="button" role="tab" aria-selected={newGroupMode === "join"} onClick={() => { setNewGroupMode("join"); setNewGroupError(""); }}>Join with code</button>
        </div>
        {newGroupMode === "create" ? (
          <form className="create-group-form" onSubmit={handleCreateGroup}>
            <div className="cg-field">
              <span>Group name</span>
              <input
                type="text"
                required
                maxLength={60}
                placeholder="e.g. Cebu Weekend, Friday Dinner"
                value={newGroupName}
                onChange={e => setNewGroupName(e.target.value)}
              />
            </div>
            <div className="cg-field">
              <span>Target budget / goal (₱, optional)</span>
              <input
                type="number"
                min="0"
                max="999999999"
                step="0.01"
                placeholder="e.g. 5000"
                value={newGroupGoal}
                onChange={e => setNewGroupGoal(e.target.value)}
              />
            </div>
            <div className="cg-field">
              <span>Cover theme</span>
              <div className="cg-biomes">
                {(["beach", "camp", "foodtrip", "class"] as const).map(b => (
                  <button
                    key={b}
                    type="button"
                    aria-pressed={newGroupBiome === b}
                    onClick={() => setNewGroupBiome(b)}
                  >
                    {b === "foodtrip" ? "Food trip" : b.charAt(0).toUpperCase() + b.slice(1)}
                  </button>
                ))}
              </div>
            </div>
            {newGroupError && <p className="cg-error" role="alert">{newGroupError}</p>}
            <button type="submit" className="cg-submit" disabled={newGroupBusy}>
              {newGroupBusy ? "Creating…" : "Create group"}
            </button>
          </form>
        ) : (
          <form className="create-group-form" onSubmit={handleJoinGroup}>
            <div className="cg-field">
              <span>Invite code</span>
              <input
                type="text"
                required
                maxLength={12}
                placeholder="e.g. AB12CD"
                value={joinCode}
                onChange={e => setJoinCode(e.target.value.toUpperCase())}
              />
            </div>
            {newGroupError && <p className="cg-error" role="alert">{newGroupError}</p>}
            <button type="submit" className="cg-submit" disabled={newGroupBusy}>
              {newGroupBusy ? "Joining…" : "Join group"}
            </button>
          </form>
        )}
      </div>
    </dialog>
    <dialog ref={profileDialog} className="profile-dialog" aria-labelledby="profile-title" onClick={e => { if (e.target === profileDialog.current) profileDialog.current.close(); }}>
      <div className="create-group-body">
        <div className="create-group-head">
          <h2 id="profile-title">Your profile</h2>
          <button type="button" className="create-close" aria-label="Close" onClick={() => profileDialog.current?.close()}><X /></button>
        </div>
        <div className="profile-hero">
          <div className="profile-avatar-lg" style={{ background: profileColor || "#ceff00" }}>
            {profile?.avatarUrl ? (
              <img src={profile.avatarUrl} alt={profileName || name} />
            ) : (
              (profileName || name || "A").slice(0, 1).toUpperCase()
            )}
          </div>
          <div className="profile-hero-info">
            <div className="profile-name-preview">{profileName.trim() || name}</div>
            {profile?.email && !profile.email.endsWith("@oauth.ambagup.invalid") && (
              <small>{profile.email}</small>
            )}
            <div className="profile-badges">
              <span className="profile-pill">{PROVIDER_BADGE[profile?.provider || "local"] || profile?.provider || "Account"}</span>
              {profile?.createdAt && (
                <span className="profile-pill muted">
                  Joined {new Date(profile.createdAt).toLocaleDateString("en-PH", { month: "short", year: "numeric" })}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="profile-stats">
          <div>
            <small>Groups</small>
            <b>{groups.length}</b>
          </div>
          <div>
            <small>Expenses</small>
            <b>{activity.length}</b>
          </div>
        </div>
        <form className="create-group-form" onSubmit={handleSaveProfile}>
          <div className="cg-field">
            <span>Display name</span>
            <input
              type="text"
              required
              maxLength={40}
              placeholder="Your name or nickname"
              value={profileName}
              onChange={e => setProfileName(e.target.value)}
            />
          </div>
          <div className="cg-field">
            <span>Avatar color</span>
            <div className="profile-colors">
              {PROFILE_COLORS.map(c => (
                <button
                  key={c.value}
                  type="button"
                  className="profile-swatch"
                  aria-label={c.label}
                  aria-pressed={profileColor.toLowerCase() === c.value.toLowerCase()}
                  style={{ background: c.value }}
                  onClick={() => setProfileColor(c.value)}
                >
                  {profileColor.toLowerCase() === c.value.toLowerCase() && <Check size={14} />}
                </button>
              ))}
            </div>
          </div>
          {profileError && <p className="cg-error" role="alert">{profileError}</p>}
          {profileSaved && <p className="profile-saved" role="status">{profileSaved}</p>}
          <div className="profile-actions">
            <button type="submit" className="cg-submit" disabled={profileBusy}>
              {profileBusy ? "Saving…" : "Save changes"}
            </button>
            {demo ? (
              <a className="profile-signout" href="/">Exit demo</a>
            ) : (
              <button type="button" className="profile-signout" onClick={logout}>
                <LogOut size={15} /> Sign out
              </button>
            )}
          </div>
        </form>
      </div>
    </dialog>
    {(scanModal.roomId || group) && (
      <ReceiptScanModal
        isOpen={scanModal.open}
        initialMode={scanModal.mode}
        roomId={scanModal.roomId || group!.id}
        roomName={scanModal.roomName || group!.name}
        demo={demo}
        onClose={() => setScanModal(prev => ({ ...prev, open: false }))}
        onConfirmExpense={handleConfirmExpense}
      />
    )}
  </main>;
}

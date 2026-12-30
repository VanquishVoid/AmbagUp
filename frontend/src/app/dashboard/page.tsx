"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowRight,
  Plus,
  Search,
  Moon,
  Sun,
  LogOut,
  X,
  LayoutGrid,
  ReceiptText,
  Users,
  Eye,
  EyeOff,
  ScanLine,
  MessageSquareText,
  ShieldCheck,
  BarChart3,
  Copy,
  Check,
  Pencil,
  Trash2,
  MoreHorizontal,
  ChevronDown,
  Clock,
  CheckCircle2,
  XCircle,
  Loader2,
  QrCode,
} from "lucide-react";
import PaymentDetails from "./PaymentDetails";
import { Settlement, GroupActions, RoomChat, RoomTools, useActivity } from "./RoomTools";
import Wordmark from "@/components/brand/Wordmark";
import ReceiptScanModal, { ConfirmedExpensePayload } from "@/components/room/ReceiptScanModal";
import GroupAiChatPanel from "@/components/room/GroupAiChatPanel";
import RepaymentsPanel from "@/components/room/RepaymentsPanel";
import GroupSummaryPanel from "@/components/room/GroupSummaryPanel";
import RoomExtrasPanel from "@/components/room/RoomExtrasPanel";
import ProfileSettingsModal, { DEFAULT_PRIVACY_SETTINGS, ProfileData } from "@/components/profile/ProfileSettingsModal";
import { getBudgetBurnStatus } from "@/lib/expenseMeta";
import { downloadReceiptSummaryPng } from "@/lib/summaryCardPng";
import { useTheme } from "@/components/ui/ThemeProvider";
import NotificationCenter, { NotificationItem } from "@/components/ui/NotificationCenter";
import {
  ConfirmModal,
  DashboardSkeleton,
  ToastMessage,
  ToastViewport,
} from "@/components/ui/FeedbackUI";
import {
  dropdownVariants,
  EASE_STANDARD,
  listItemVariants,
  pageVariants,
  staggerListVariants,
  useCountUp,
} from "@/lib/motion";
import "@/components/landing/landing.css";
import "./dashboard.css";
import "./room.css";
import "@/components/ui/dashboard-interactions.css";

type Expense = { id?: string; title: string; amount: number; date: string; mine?: boolean; canEdit?: boolean; edit?: { revision: number; shares: Record<string, number> } };
type Group = { id: string; name: string; biome: string; target_amount?: number; targetAmount?: number; inviteCode?: string | null; members: number; balance: number | null; expenses: Expense[] };
type Profile = ProfileData;
type Account = { userId?: string; name: string; profile?: Profile; groups: Group[]; live?: boolean; roomTools?: boolean };

interface PaymentActivityItem {
  id: string;
  roomId: string;
  roomName: string;
  submittedByName: string;
  recipientName: string | null;
  amount: number;
  paymentMethod: string | null;
  referenceNumber: string | null;
  status: string;
  statusLabel: string;
  rejectionReason: string | null;
  canVerify?: boolean;
  createdAt: string;
}

interface TimelineEntry {
  id: string;
  kind: "expense" | "payment";
  title: string;
  subtitle: string;
  amount: number;
  status: "pending" | "approved" | "rejected" | "completed";
  statusText: string;
  group: Group;
  dateIso: string;
  mine?: boolean;
  referenceNumber?: string | null;
  paymentMethod?: string | null;
  recipientName?: string | null;
  rejectionReason?: string | null;
  canVerify?: boolean;
}

const AVATAR_SWATCHES = ["#C6FF00", "#38bdf8", "#fbbf24", "#4ade80", "#f472b6", "#a78bfa"];
const STACK_INITIALS = ["M", "J", "K", "B", "S", "C", "A", "R"];

function MemberAvatarStack({ count, groupId }: { count: number; groupId: string }) {
  const safeCount = Math.max(1, count);
  const shown = Math.min(safeCount, 4);
  const overflow = Math.max(0, safeCount - shown);
  const seed = groupId.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return (
    <span className="member-stack" aria-hidden="true">
      {Array.from({ length: shown }, (_, idx) => {
        const bg = AVATAR_SWATCHES[(seed + idx) % AVATAR_SWATCHES.length];
        const letter = STACK_INITIALS[(seed + idx * 3) % STACK_INITIALS.length];
        return (
          <span key={idx} className="member-avatar-chip" style={{ background: bg }}>
            {letter}
          </span>
        );
      })}
      {overflow > 0 && <span className="member-avatar-chip more">+{overflow}</span>}
    </span>
  );
}

function AnimatedBalance({
  amount,
  hidden,
  uncertain,
}: {
  amount: number;
  hidden: boolean;
  uncertain: boolean;
}) {
  const animated = useCountUp(amount, 800, !uncertain);
  const formatted = money(animated);
  const fontSize = `min(22cqw, ${145 / Math.max(formatted.length, 4)}cqw, 92px)`;
  return (
    <strong style={{ fontSize }}>
      <span className="balance-amount-wrap" data-hidden={hidden ? "true" : "false"}>
        {uncertain ? "—" : <><em>₱</em>{formatted.slice(1)}</>}
      </span>
    </strong>
  );
}

const sample: Account = {
  name: "Jules",
  profile: {
    id: "demo-jules",
    name: "Jules",
    email: "jules@ambagup.demo",
    avatarUrl: null,
    privacySettings: DEFAULT_PRIVACY_SETTINGS,
    hasPassword: true,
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

const covers = [["beach", "Trip"], ["foodtrip", "Food"], ["class", "Class"]];

function NewGroup({ invite, demo, close, created }: {
  invite: string; demo: boolean; close: () => void; created: (group: Group) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [name, setName] = useState("");
  const [biome, setBiome] = useState("beach");
  const [goal, setGoal] = useState("");
  const [joining, setJoining] = useState(!!invite);
  const [code, setCode] = useState(invite);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { modal.current?.showModal(); }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    if (!joining && !name.trim()) return setError("Give your group a name.");
    const draft = { name: name.trim(), biome, target_amount: Number(goal) };
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      if (joining && demo) return setError("Sign in to join a real group.");
      if (demo) {
        created({ ...draft, id: crypto.randomUUID(), members: 1, expenses: [], balance: 0 });
        return;
      }
      const token = localStorage.getItem("ambagup_token");
      if (!token) return setError("Your session expired. Please sign in again.");
      const post = (path: string, body: object) => fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
      });
      if (joining) {
        const response = await post("/api/rooms/join", { inviteCode: code.trim().toUpperCase() });
        const data = await response.json();
        if (!response.ok || !data.room?.id) {
          setError(data.error?.message || "Couldn’t join that group. Check the code.");
          return;
        }
        const dashboard = await fetch("/api/dashboard", { headers: { Authorization: "Bearer " + token } });
        const joined = dashboard.ok && (await dashboard.json()).groups.find((g: Group) => g.id === data.room.id);
        if (!joined) return setError("You joined the group. Refresh the dashboard to load it.");
        created(joined);
        return;
      }
      // Only a missing route permits a second POST. An interrupted save may have succeeded.
      let result = await post("/api/rooms", { name: draft.name, biome, mode: draft.target_amount>0?'pool':'splitter', targetAmount: draft.target_amount });
      if (result.status === 404) result = await post("/api/groups", draft);
      const data = await result.json();
      if (result.status === 404) {
        setError("This server hasn’t been updated for group creation yet. No group was saved.");
        return;
      }
      const room = data.room ?? data.group;
      if (!result.ok || !room?.id) {
        setError(data.error?.message || (typeof data.error === "string" ? data.error : "Couldn’t create your group."));
        return;
      }
      created(room);
    } catch {
      setError("We couldn’t confirm the save. Check your groups before retrying.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <dialog className="newGroup" ref={modal} aria-labelledby="new-title"
    onCancel={e => saving ? e.preventDefault() : close()}
    onClick={e => { if (!saving && e.target === modal.current) close(); }}>
    <form onSubmit={submit}>
      <div className={"cover " + biome}>
        <button type="button" disabled={saving} aria-label="Close" onClick={close}><X /></button>
      </div>
      <fieldset className="ledger" disabled={saving}>
        <small>{demo ? "Demo · Clears on reload" : joining ? "Use your invitation" : "You’ll be the first member"}</small>
        <h2 id="new-title">{joining ? "Join group" : "New group"}</h2>
        {!demo && <div className="choices">
          <button type="button" aria-pressed={!joining} onClick={() => { setJoining(false); setError(""); }}>Create new</button>
          <button type="button" aria-pressed={joining} onClick={() => { setJoining(true); setError(""); }}>Join by code</button>
        </div>}
        {joining ? <label>Invite code
          <input required autoFocus maxLength={12} pattern="[A-Za-z0-9]{4,12}" autoComplete="off"
            value={code} onChange={e => setCode(e.target.value.trim().toUpperCase())} />
        </label> : <>
        <label>Group name
          <input autoFocus required maxLength={60} placeholder="Cebu weekend" value={name}
            onChange={e => { setName(e.target.value); setError(""); }} />
        </label>
        <div className="choices" role="group" aria-label="Group cover">
          {covers.map(([value, title]) => <button type="button" key={value} aria-pressed={biome === value}
            onClick={() => setBiome(value)}>{title}</button>)}
        </div>
        <label>Fund goal (₱) · Optional
          <input type="number" inputMode="decimal" step="0.01" min="0" max="999999999" placeholder="No target"
            value={goal} onChange={e => setGoal(e.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        </>}
        {joining && error && <p role="alert">{error}</p>}
        <button className="action" type="submit">{saving ? "Please wait…" : joining ? "Join group" : demo ? "Create sample group" : "Create group"} <ArrowRight /></button>
      </fieldset>
    </form>
  </dialog>;
}

export default function Dashboard() {
  const { isDark: dark, toggleLightDark, syncFromAccount } = useTheme();
  const [account, setAccount] = useState<Account>();
  const [demo, setDemo] = useState(false);
  const [error, setError] = useState("");
  const [hidden, setHidden] = useState(false);
  const [tab, setTab] = useState(0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [group, setGroup] = useState<Group>();
  const [creating, setCreating] = useState(false);
  const [selectedBill, setSelectedBill] = useState("");
  const [chatGroupId, setChatGroupId] = useState<string>("");
  const [roomTab, setRoomTab] = useState<"expenses" | "chat" | "repayments" | "summary">("expenses");
  useEffect(() => { if (roomTab !== "repayments") setSelectedBill(""); }, [roomTab]);
  const [scanModal, setScanModal] = useState<{ open: boolean; mode: "scan" | "manual"; roomId?: string; roomName?: string; correction?: Expense }>({ open: false, mode: "scan" });
  const [newGroupMode, setNewGroupMode] = useState<"create" | "join">("create");
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupGoal, setNewGroupGoal] = useState("");
  const [newGroupBiome, setNewGroupBiome] = useState<"beach" | "camp" | "foodtrip" | "class">("beach");
  const [joinCode, setJoinCode] = useState("");
  const [newGroupBusy, setNewGroupBusy] = useState(false);
  const [newGroupError, setNewGroupError] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const [editingExpense, setEditingExpense] = useState<{ id: string; title: string; amount: string; date: string } | null>(null);
  const [confirmDeleteExpense, setConfirmDeleteExpense] = useState<{ id: string; title: string } | null>(null);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [expenseBusy, setExpenseBusy] = useState(false);
  const [expenseActionError, setExpenseActionError] = useState("");
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileInitialSection, setProfileInitialSection] = useState<"profile" | "gcash" | "privacy">("profile");
  const [paymentReturn, setPaymentReturn] = useState<{ paymentId: string; roomId: string; hint: string | null } | null>(null);
  const [openMenuGroupId, setOpenMenuGroupId] = useState<string | null>(null);
  const [expandedActivityId, setExpandedActivityId] = useState<string | null>(null);
  const [roomPayments, setRoomPayments] = useState<PaymentActivityItem[]>([]);
  const [readNotifIds, setReadNotifIds] = useState<Set<string>>(() => new Set());
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const createDialog = useRef<HTMLDialogElement>(null);

  useEffect(()=>{
    const onSessionChange = (event:StorageEvent) => {
      if (event.key === "ambagup_token" || event.key === null) location.reload();
    };
    window.addEventListener("storage",onSessionChange);
    return ()=>window.removeEventListener("storage",onSessionChange);
  },[]);
  useEffect(()=>{if (!group) dialog.current?.close();},[group]);

  const [invite,setInvite] = useState("");
  const [syncError,setSyncError] = useState(false);
  const feed = useActivity(demo ? undefined : group?.id, account?.live);
  const latest = useRef(0);

  useEffect(()=>{
    if (!account || demo) return;
    const refresh = () => { if (!document.hidden) void refreshDashboard(group?.id); };
    const timer=setInterval(refresh,15000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{clearInterval(timer); document.removeEventListener("visibilitychange",refresh);};
    // Only the room ID and session determine which snapshot to refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[!!account,demo,group?.id]);

  const pushToast = useCallback((tone: ToastMessage["tone"], message: string) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const loadPaymentsFeed = useCallback(async (groupsList: Group[], isDemoMode: boolean) => {
    if (isDemoMode) {
      setRoomPayments([
        {
          id: "demo-p1",
          roomId: "cebu",
          roomName: "Cebu weekend",
          submittedByName: "Sam",
          recipientName: "You",
          amount: 420,
          paymentMethod: "p2p_gcash_qr",
          referenceNumber: "GC-9084127",
          status: "pending_verification",
          statusLabel: "Awaiting Verification",
          rejectionReason: null,
          canVerify: true,
          createdAt: "2026-12-29T07:20:00Z",
        },
        {
          id: "demo-p2",
          roomId: "dinner",
          roomName: "Friday dinner",
          submittedByName: "Kai",
          recipientName: "Jules",
          amount: 300,
          paymentMethod: "p2p_gcash_qr",
          referenceNumber: "GC-7741290",
          status: "verified",
          statusLabel: "Approved",
          rejectionReason: null,
          canVerify: false,
          createdAt: "2026-12-28T11:45:00Z",
        },
        {
          id: "demo-p3",
          roomId: "cebu",
          roomName: "Cebu weekend",
          submittedByName: "Bea",
          recipientName: "Jules",
          amount: 600,
          paymentMethod: "manual_gcash",
          referenceNumber: "GC-5510023",
          status: "rejected",
          statusLabel: "Rejected",
          rejectionReason: "Reference number did not match GCash inbox.",
          canVerify: false,
          createdAt: "2026-12-27T09:15:00Z",
        },
      ]);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token || groupsList.length === 0) {
      setRoomPayments([]);
      return;
    }

    try {
      const results = await Promise.all(
        groupsList.slice(0, 8).map(async (g) => {
          const res = await fetch(`/api/payments?roomId=${encodeURIComponent(g.id)}`, {
            headers: { Authorization: "Bearer " + token },
          }).catch(() => null);
          if (!res || !res.ok) return [] as PaymentActivityItem[];
          const body = await res.json().catch(() => null);
          const list = Array.isArray(body?.payments) ? body.payments : [];
          return list.map((p: Record<string, unknown>) => ({
            id: String(p.id),
            roomId: g.id,
            roomName: g.name,
            submittedByName: String(p.submittedByName || "Member"),
            recipientName: p.recipientName ? String(p.recipientName) : null,
            amount: Number(p.amount || 0),
            paymentMethod: p.paymentMethod ? String(p.paymentMethod) : null,
            referenceNumber: p.referenceNumber ? String(p.referenceNumber) : null,
            status: String(p.status || "pending"),
            statusLabel: String(p.statusLabel || "Pending"),
            rejectionReason: p.rejectionReason ? String(p.rejectionReason) : null,
            canVerify: Boolean(p.canVerify),
            createdAt: String(p.createdAt || new Date().toISOString()),
          })) as PaymentActivityItem[];
        })
      );
      const flat = results.flat().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      setRoomPayments(flat);
    } catch {
      // Keep dashboard resilient if payments feed temporarily fails.
    }
  }, []);

  async function refreshDashboard(selectedGroupId?: string) {
    if (demo) return;
    const token = localStorage.getItem("ambagup_token");
    if (!token) return;
    const sequence = ++latest.current;
    try {
      const response = await fetch("/api/dashboard", { headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(10000) });
      if (response.status === 401) { logout(); return null; }
      if (!response.ok) throw Error();
      const next: Account = await response.json();
      if (sequence !== latest.current) return null;
      setSyncError(false);
      setAccount(prev => ({ ...next, profile: prev?.profile }));
      void loadPaymentsFeed(next.groups, false);
      if (selectedGroupId) {
        const updated = next.groups.find(g => g.id === selectedGroupId) ?? null;
        setGroup(current => current?.id === selectedGroupId ? (updated ?? undefined) : current);
        return updated;
      }
    } catch {
      if (sequence === latest.current) setSyncError(true);
    }
    return null;
  }

  function openNewGroupDialog(mode: "create" | "join" = "create") {
    setNewGroupMode(mode);
    setNewGroupError("");
    createDialog.current?.showModal();
  }

  function openProfileDialog(section: "profile" | "gcash" | "privacy" = "profile") {
    setProfileInitialSection(section);
    setProfileOpen(true);
  }

  function handleProfileSaved(updated: ProfileData, newToken?: string) {
    if (newToken) localStorage.setItem("ambagup_token", newToken);
    if (!demo) localStorage.setItem("ambagup_user", JSON.stringify(updated));
    setAccount(prev =>
      prev
        ? {
            ...prev,
            name: updated.name,
            profile: updated,
          }
        : prev
    );
    pushToast("success", "Profile settings saved.");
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
      pushToast("success", `Group "${trimmed}" created.`);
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
      pushToast("success", `Group "${trimmed}" created.`);
    } catch {
      setNewGroupError("Network error while creating group. Please try again.");
      pushToast("error", "Could not create group. Check your connection.");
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
      pushToast("success", `Joined "${(joined ?? data.room).name}".`);
    } catch {
      setNewGroupError("Network error while joining group. Please try again.");
      pushToast("error", "Could not join group. Check your connection.");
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
      if (!account || !group || group.id !== payload.roomId) return;
      const cents = Math.round(payload.totalAmount * 100);
      const updated = {
        ...group, expenses: [nextExpense, ...group.expenses],
        balance: group.balance === null ? null :
          (Math.round(group.balance * 100) + cents - Math.ceil(cents / group.members)) / 100,
      };
      setGroup(updated);
      setAccount({ ...account, groups: account.groups.map(g => g.id === updated.id ? updated : g) });
      pushToast("success", `Expense "${payload.title}" added.`);
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) throw new Error("Your session expired. Please sign in again.");

    const editing=scanModal.open?scanModal.correction:undefined;
    const response = await fetch(editing?.id?"/api/expenses/"+encodeURIComponent(editing.id)+"/correction":"/api/expenses", {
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
        splitMode: payload.splitMode,
        shares: payload.shares,
        ...(editing?{revision:editing.edit?.revision,members:feed.data?.members.map(m=>m.id)}:{}),
      }),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.success) {
      throw new Error(data?.error?.message || "Could not save the expense. Please try again.");
    }

    feed.retry();
    await refreshDashboard(payload.roomId);
    pushToast("success", `Expense "${payload.title}" saved.`);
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
      pushToast("success", "Expense updated.");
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
      pushToast("success", "Expense updated.");
    } catch {
      setExpenseActionError("Network error while updating expense.");
      pushToast("error", "Could not update expense.");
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
      setConfirmDeleteExpense(null);
      pushToast("success", "Expense deleted.");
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
        const msg = data?.error?.message || "Could not delete expense.";
        setExpenseActionError(msg);
        pushToast("error", msg);
        setConfirmDeleteExpense(null);
        return;
      }
      setConfirmDeleteExpense(null);
      if (editingExpense?.id === expenseId) setEditingExpense(null);
      await refreshDashboard(group.id);
      pushToast("success", "Expense deleted.");
    } catch {
      setExpenseActionError("Network error while deleting expense.");
      pushToast("error", "Network error while deleting expense.");
    } finally {
      setExpenseBusy(false);
    }
  }

  useEffect(() => {
    try {
      const savedRead = JSON.parse(localStorage.getItem("ambagup_notif_read") || "[]");
      if (Array.isArray(savedRead)) setReadNotifIds(new Set(savedRead.map(String)));
    } catch {
      // Ignore malformed storage.
    }
  }, []);

  useEffect(() => {
    if (!openMenuGroupId) return;
    const onOutside = () => setOpenMenuGroupId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuGroupId(null);
    };
    window.addEventListener("click", onOutside);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", onOutside);
      window.removeEventListener("keydown", onKey);
    };
  }, [openMenuGroupId]);

  useEffect(() => {
    setHidden(localStorage.getItem("ambagup_private") === "yes");
    if (new URLSearchParams(location.search).get("demo") === "1") {
      setDemo(true);
      setAccount(sample);
      void loadPaymentsFeed(sample.groups, true);
      return;
    }
    const token = localStorage.getItem("ambagup_token");
    const incoming = new URLSearchParams(location.hash.slice(1)).get("join")?.toUpperCase();
    if (incoming && /^[A-Z0-9]{4,12}$/.test(incoming)) {
      sessionStorage.setItem("ambagup_invite",incoming);
      history.replaceState(null,"",location.pathname);
    }
    const pending = sessionStorage.getItem("ambagup_invite");
    if (pending && token) {setInvite(pending); setCreating(true);}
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
          if (meData.user.themePreference) {
            syncFromAccount(meData.user.themePreference);
          }
        }
      }
      setAccount(dashData);
      void loadPaymentsFeed(dashData.groups, false);
      const qp = new URLSearchParams(location.search);
      const retPayId = qp.get("payment_id");
      const retRoomId = qp.get("room_id");
      const directRoomId = qp.get("room");
      if (retPayId && retRoomId) {
        const targetGroup = dashData.groups.find(g => g.id === retRoomId);
        if (targetGroup) {
          setGroup(targetGroup);
          setRoomTab("repayments");
          setPaymentReturn({ paymentId: retPayId, roomId: retRoomId, hint: qp.get("gateway_return") });
          setTimeout(() => dialog.current?.showModal(), 50);
        }
        history.replaceState(null, "", "/dashboard");
      } else if (directRoomId) {
        const targetGroup = dashData.groups.find(g => g.id === directRoomId);
        if (targetGroup) {
          setGroup(targetGroup);
          setRoomTab("expenses");
          setTimeout(() => dialog.current?.showModal(), 50);
        }
        history.replaceState(null, "", "/dashboard");
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError("We couldn’t load your groups.");
    });
    return () => controller.abort();
  }, []);

  const activity = useMemo(() => (account?.groups ?? []).flatMap(g =>
    g.expenses.map(item => ({ ...item, group: g, time: Date.parse(item.date) })))
    .sort((a, b) => b.time - a.time), [account]);

  const timelineItems = useMemo<TimelineEntry[]>(() => {
    const groupsById = new Map((account?.groups ?? []).map(g => [g.id, g]));
    const expenseEntries: TimelineEntry[] = activity.map((item, idx) => ({
      id: `exp_${item.id || idx}_${item.group.id}`,
      kind: "expense",
      title: item.title,
      subtitle: `${item.group.name} · ${item.mine ? "Paid by you" : "Shared expense"}`,
      amount: item.amount,
      status: "completed",
      statusText: item.mine ? "Paid by you" : "Completed",
      group: item.group,
      dateIso: item.date,
      mine: item.mine,
    }));

    const paymentEntries: TimelineEntry[] = roomPayments
      .map((p) => {
        const g = groupsById.get(p.roomId);
        if (!g) return null;
        const normStatus: TimelineEntry["status"] =
          p.status === "pending" || p.status === "pending_verification" || p.status === "processing"
            ? "pending"
            : p.status === "verified" || p.status === "paid"
              ? "approved"
              : p.status === "rejected" || p.status === "failed"
                ? "rejected"
                : "completed";
        return {
          id: `pay_${p.id}`,
          kind: "payment" as const,
          title: `${p.submittedByName} → ${p.recipientName || g.name}`,
          subtitle: `${g.name} · ${p.paymentMethod === "p2p_gcash_qr" ? "P2P GCash QR" : p.paymentMethod || "Repayment"}`,
          amount: p.amount,
          status: normStatus,
          statusText: p.statusLabel,
          group: g,
          dateIso: p.createdAt,
          referenceNumber: p.referenceNumber,
          paymentMethod: p.paymentMethod,
          recipientName: p.recipientName,
          rejectionReason: p.rejectionReason,
          canVerify: p.canVerify,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return [...paymentEntries, ...expenseEntries].sort(
      (a, b) => Date.parse(b.dateIso) - Date.parse(a.dateIso)
    );
  }, [account, activity, roomPayments]);

  const notifications = useMemo<NotificationItem[]>(() => {
    const payNotifs: NotificationItem[] = roomPayments.slice(0, 12).map((p) => {
      const isPending =
        p.status === "pending" || p.status === "pending_verification" || p.status === "processing";
      const isApproved = p.status === "verified" || p.status === "paid";
      const isRejected = p.status === "rejected" || p.status === "failed";
      const statusVal: NotificationItem["status"] = isPending
        ? "pending"
        : isApproved
          ? "approved"
          : isRejected
            ? "rejected"
            : "completed";
      const title = p.canVerify && isPending
        ? `Confirm ${money(p.amount)} from ${p.submittedByName}`
        : isApproved
          ? `Payment of ${money(p.amount)} approved`
          : isRejected
            ? `Payment of ${money(p.amount)} rejected`
            : `${p.submittedByName} submitted ${money(p.amount)}`;
      const subtitle = p.canVerify && isPending
        ? `P2P GCash payment awaiting your confirmation${p.referenceNumber ? ` · Ref ${p.referenceNumber}` : ""}`
        : isRejected && p.rejectionReason
          ? `Reason: ${p.rejectionReason}`
          : p.referenceNumber
            ? `Ref ${p.referenceNumber}${p.recipientName ? ` · To ${p.recipientName}` : ""}`
            : `Repayment in ${p.roomName}`;
      return {
        id: `notif_pay_${p.id}_${p.status}`,
        roomId: p.roomId,
        roomName: p.roomName,
        title,
        subtitle,
        status: statusVal,
        actionNeeded: Boolean(p.canVerify && isPending),
        targetTab: "repayments",
        createdAt: p.createdAt,
      };
    });

    const expNotifs: NotificationItem[] = activity.slice(0, 4).map((e, i) => ({
      id: `notif_exp_${e.id || i}`,
      roomId: e.group.id,
      roomName: e.group.name,
      title: `Expense: ${e.title}`,
      subtitle: `${money(e.amount)} · ${e.mine ? "Recorded by you" : "Shared with group"}`,
      status: "completed",
      actionNeeded: false,
      targetTab: "expenses",
      createdAt: e.date,
    }));

    return [...payNotifs, ...expNotifs].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
  }, [roomPayments, activity]);

  const pendingByGroup = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of roomPayments) {
      if (
        (p.status === "pending" || p.status === "pending_verification") &&
        p.canVerify
      ) {
        counts.set(p.roomId, (counts.get(p.roomId) ?? 0) + 1);
      }
    }
    return counts;
  }, [roomPayments]);

  const markNotifRead = useCallback((id: string) => {
    setReadNotifIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      try {
        localStorage.setItem("ambagup_notif_read", JSON.stringify(Array.from(next).slice(-100)));
      } catch {
        // Ignore storage error.
      }
      return next;
    });
  }, []);

  const markAllNotifsRead = useCallback(() => {
    setReadNotifIds((prev) => {
      const next = new Set(prev);
      notifications.forEach((n) => next.add(n.id));
      try {
        localStorage.setItem("ambagup_notif_read", JSON.stringify(Array.from(next).slice(-100)));
      } catch {
        // Ignore storage error.
      }
      return next;
    });
  }, [notifications]);

  const root = "dash" + (dark ? " night" : "");
  if (!account) {
    if (!error) {
      return (
        <main className={root}>
          <header>
            <div className="wrap">
              <a href="/" aria-label="AmbagUp home"><Wordmark /></a>
            </div>
          </header>
          <DashboardSkeleton />
        </main>
      );
    }
    return (
      <main className={root}>
        <div className="gate">
          <a href="/"><Wordmark /></a>
          <h1>{error}</h1>
          <a className="action" href={error.startsWith("Sign") ? "/?login=1" : "/dashboard"}>
            {error.startsWith("Sign") ? "Sign in" : "Retry"} <ArrowRight />
          </a>
          <a href="/dashboard?demo=1">Explore sample dashboard</a>
        </div>
      </main>
    );
  }

  const { groups, name, profile } = account;
  const resolvedProfile: ProfileData = profile ?? {
    id: "current-user",
    name,
    email: "",
    avatarUrl: null,
    privacySettings: DEFAULT_PRIVACY_SETTINGS,
    hasPassword: false,
    provider: "local",
  };
  const avatarInitial = (resolvedProfile.name || name || "A").slice(0, 1).toUpperCase();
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
    setOpenMenuGroupId(null);
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  const privacy = (
    <button
      type="button"
      className="privacy"
      aria-label={hidden ? "Show amounts" : "Hide amounts"}
      title={hidden ? "Show amounts" : "Hide amounts"}
      onClick={() => {
        localStorage.setItem("ambagup_private", hidden ? "no" : "yes");
        setHidden(!hidden);
      }}
    >
      {hidden ? <EyeOff /> : <Eye />}
    </button>
  );
  const open = (g: Group, initialRoomTab: "expenses" | "repayments" | "summary" = "expenses") => {
    setGroup(g);
    setRoomTab(initialRoomTab);
    setCopiedCode(false);
    setEditingExpense(null);
    setConfirmDeleteExpense(null);
    setExpenseActionError("");
    setOpenMenuGroupId(null);
    dialog.current?.showModal();
    dialog.current?.scrollTo(0, 0);
  };
  const openGroupChat = (g: Group) => {
    setChatGroupId(g.id);
    setOpenMenuGroupId(null);
    dialog.current?.close();
    navigate(2);
  };
  const activeChatGroup = groups.find(g => g.id === chatGroupId) ?? groups[0];
  const spent = group?.expenses.reduce((sum, e) => sum + Math.round(e.amount * 100), 0) ?? 0;
  const paid = group?.expenses.reduce((sum, e) => sum + (e.mine ? Math.round(e.amount * 100) : 0), 0) ?? 0;
  const cebu = demo && group?.id === "cebu";
  const goal = group?.targetAmount ?? group?.target_amount ?? 0;
  const nav = (
    <nav aria-label="Dashboard">
      {tabs.map((label, i) => {
        const Icon = icons[i];
        const active = tab === i;
        return (
          <button
            key={label}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => navigate(i)}
          >
            {active && (
              <motion.span
                layoutId="dash-nav-pill"
                className="nav-active-pill"
                transition={{ duration: 0.2, ease: EASE_STANDARD }}
              />
            )}
            <Icon />
            {label}
          </button>
        );
      })}
    </nav>
  );
  const entries = (items: Expense[], allowManage = false) => items.map((item, i) => {
    const owner = "group" in item ? item.group as Group : null;
    const key = item.id || String(i);
    const isEditing = allowManage && item.id && editingExpense?.id === item.id;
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
              {expenseBusy ? <Loader2 size={14} className="dash-btn-spin" /> : <Check size={14} />}
              {expenseBusy ? "Saving…" : "Save"}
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
            <button
              type="button"
              className="entry-icon-btn"
              aria-label={`Edit ${item.title}`}
              title="Edit expense"
              onClick={() => {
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
                setConfirmDeleteExpense({ id: item.id!, title: item.title });
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        )}
      </div>
    );
  });

  const renderActivityTimeline = (items: TimelineEntry[]) => (
    <motion.div
      className="activity-timeline"
      variants={staggerListVariants}
      initial="hidden"
      animate="visible"
    >
      {items.map((item) => {
        const isExpanded = expandedActivityId === item.id;
        return (
          <motion.div key={item.id} className="act-row" variants={listItemVariants}>
            <button
              type="button"
              className="act-row-btn"
              aria-expanded={isExpanded}
              onClick={() => setExpandedActivityId(isExpanded ? null : item.id)}
            >
              <span className={`act-node ${item.status}`}>
                {item.status === "pending" ? (
                  <Clock />
                ) : item.status === "approved" ? (
                  <CheckCircle2 />
                ) : item.status === "rejected" ? (
                  <XCircle />
                ) : (
                  <ReceiptText />
                )}
              </span>
              <span className="desc" style={{ fontSize: 15 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span>{item.title}</span>
                  <span className={`act-status-badge ${item.status}`}>{item.statusText}</span>
                </span>
                <small>
                  {item.subtitle} · {new Date(item.dateIso).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}
                </small>
              </span>
              <b style={{ fontSize: 15 }}>
                <span className="balance-amount-wrap" data-hidden={hidden ? "true" : "false"}>
                  {money(item.amount)}
                </span>
              </b>
              <ChevronDown className="act-chevron" data-open={isExpanded ? "true" : "false"} />
            </button>
            <AnimatePresence initial={false}>
              {isExpanded && (
                <motion.div
                  className="act-expand-panel"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: EASE_STANDARD }}
                >
                  <div className="act-expand-card">
                    <div className="act-expand-meta">
                      <span>Group: {item.group.name}</span>
                      <span>
                        Date: {new Date(item.dateIso).toLocaleDateString("en-PH", { year: "numeric", month: "short", day: "numeric" })}
                      </span>
                      {item.referenceNumber && <span>Ref: {item.referenceNumber}</span>}
                      {item.recipientName && <span>Recipient: {item.recipientName}</span>}
                    </div>
                    {item.rejectionReason && (
                      <div style={{ color: "#dc2626", fontWeight: 700 }}>
                        Rejection reason: {item.rejectionReason}
                      </div>
                    )}
                    <div className="act-expand-actions">
                      <button
                        type="button"
                        className="act-jump-btn"
                        onClick={() => open(item.group, item.kind === "payment" ? "repayments" : "expenses")}
                      >
                        {item.kind === "payment"
                          ? item.canVerify && item.status === "pending"
                            ? "Verify Payment"
                            : "Open Repayments"
                          : "Open Group"}
                        <ArrowUpRight size={13} />
                      </button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        );
      })}
    </motion.div>
  );

  return (
    <MotionConfig reducedMotion="user">
      <main className={root}>
        <header>
          <div className="wrap">
            <a href="/" aria-label="AmbagUp home"><Wordmark /></a>
            {nav}
            <NotificationCenter
              notifications={notifications}
              readIds={readNotifIds}
              onMarkRead={markNotifRead}
              onMarkAllRead={markAllNotifsRead}
              onSelect={(item) => {
                const target = groups.find((g) => g.id === item.roomId);
                if (target) open(target, item.targetTab);
              }}
            />
            <button
              type="button"
              className="header-icon-btn"
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              title={dark ? "Switch to light mode" : "Switch to dark mode"}
              onClick={() => toggleLightDark({ syncAccount: !demo })}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={dark ? "sun" : "moon"}
                  initial={{ rotate: -25, scale: 0.7, opacity: 0 }}
                  animate={{ rotate: 0, scale: 1, opacity: 1 }}
                  exit={{ rotate: 25, scale: 0.7, opacity: 0 }}
                  transition={{ duration: 0.15, ease: EASE_STANDARD }}
                  style={{ display: "grid", placeItems: "center" }}
                >
                  {dark ? <Sun /> : <Moon />}
                </motion.span>
              </AnimatePresence>
            </button>
            <button
              type="button"
              className="initial"
              aria-label="Open profile settings"
              title="Profile & settings"
              onClick={() => openProfileDialog("profile")}
            >
              {profile?.avatarUrl ? (
                <img src={profile.avatarUrl} alt={name} className="initial-img" />
              ) : (
                avatarInitial
              )}
            </button>
            {demo ? (
              <a className="exit" href="/">Exit demo</a>
            ) : (
              <button
                type="button"
                className="header-icon-btn"
                aria-label="Sign out"
                title="Sign out"
                onClick={() => setConfirmLogoutOpen(true)}
              >
                <LogOut />
              </button>
            )}
          </div>
        </header>

        <motion.div
          className="wrap board"
          key={tab}
          variants={pageVariants}
          initial="hidden"
          animate="visible"
        >
          <div className="hello">
            <div>
              <small>{demo ? "Sample dashboard" : "My dashboard"} &nbsp; / &nbsp; PHP</small>
              <h1>{tab === 0 ? "Hi, " + name.split(" ")[0] + "." : tabs[tab]}</h1>
            </div>
            {tab !== 0 && privacy}
            <button type="button" onClick={() => openNewGroupDialog("create")} className="action">
              <Plus />New group
            </button>
          </div>

          {tab === 0 && (
            <>
              <motion.section
                className="foil"
                aria-label="Group balances"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25, ease: EASE_STANDARD }}
              >
                <svg className="engrave" viewBox="0 0 1100 240" preserveAspectRatio="none" aria-hidden="true">
                  {Array.from({ length: 60 }, (_, i) => (
                    <path
                      key={i}
                      d={"M-10 " + (120 + i * 3) + " C300 " + (480 - i * 6) + " 490 " + (-180 + i * 7) + " 740 " + (60 + i * 4) + " S1000 " + (200 - i * 6) + " 1120 10"}
                    />
                  ))}
                </svg>
                {totals.map(({ amount, count }, i) => (
                  <div className="dash-sum" key={i}>
                    <span>{i ? <ArrowDownLeft /> : <ArrowUpRight />}{status(i ? 1 : -1)}</span>
                    <AnimatedBalance amount={amount} hidden={hidden} uncertain={uncertain} />
                    {uncertain || count ? (
                      <button
                        type="button"
                        className="breakdown"
                        onClick={() => navigate(1, status(uncertain ? null : i ? 1 : -1))}
                      >
                        {uncertain ? "Needs review" : count + (count === 1 ? " group" : " groups")} <ArrowRight />
                      </button>
                    ) : (
                      <small>All clear</small>
                    )}
                  </div>
                ))}
                <div className="stub"><div className="dash-barcode" /><small>AMBAGUP / PHP</small></div>
                {privacy}
              </motion.section>
              {uncertain && <p>Totals are unavailable until the splits and payments marked for review are confirmed.</p>}
            </>
          )}

          {tab === 2 ? (
            <section className="dash-chat-section" aria-label="Group Chat">
              {groups.length === 0 ? (
                <div className="dash-empty-card">
                  <MessageSquareText size={26} style={{ color: "var(--muted)" }} />
                  <h3>No group chats yet</h3>
                  <p>Create a group or join with an invite code to chat with your barkada and @AmbagAI.</p>
                  <div className="dash-empty-actions">
                    <button type="button" className="action" onClick={() => openNewGroupDialog("create")}>
                      <Plus /> New group
                    </button>
                  </div>
                </div>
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
              {tab !== 3 && (
                <section>
                  <div className="sectionTitle">
                    <h2>{tab ? "Groups" : "Your groups"} <sup>{filtered.length}</sup></h2>
                    <label>
                      <Search />
                      <input
                        type="search"
                        placeholder="Find a group"
                        aria-label="Find a group"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                      />
                      {query && (
                        <button
                          type="button"
                          className="search-clear-btn"
                          aria-label="Clear search"
                          onClick={() => setQuery("")}
                        >
                          <X />
                        </button>
                      )}
                    </label>
                  </div>

                  {tab === 1 && (
                    <div className="balanceFilters" role="group" aria-label="Balance status">
                      {["All", status(-1), status(1), status(0), ...(uncertain ? [status(null)] : [])].map(label => {
                        const pressed = filter === label;
                        return (
                          <button
                            key={label}
                            type="button"
                            aria-pressed={pressed}
                            onClick={() => setFilter(label)}
                          >
                            {pressed && (
                              <motion.span
                                layoutId="group-filter-pill"
                                className="filter-active-pill"
                                transition={{ duration: 0.18, ease: EASE_STANDARD }}
                              />
                            )}
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {filtered.length > 0 ? (
                    <motion.div variants={staggerListVariants} initial="hidden" animate="visible">
                      {filtered.map((g, i) => {
                        const pendingForMe = pendingByGroup.get(g.id) ?? 0;
                        const menuOpen = openMenuGroupId === g.id;
                        return (
                          <motion.div key={g.id} className="group-row-shell" variants={listItemVariants}>
                            <button type="button" className="groupRow" onClick={() => open(g)}>
                              <small>{String(i + 1).padStart(2, "0")}</small>
                              <span className="cover-frame">
                                <span className={"cover " + g.biome} />
                              </span>
                              <span className="desc">
                                {g.name}
                                <span className="member-stack-row">
                                  <MemberAvatarStack count={g.members} groupId={g.id} />
                                  <small style={{ marginTop: 0 }}>
                                    {g.members} {g.members === 1 ? "member" : "members"}
                                  </small>
                                  {pendingForMe > 0 && (
                                    <span className="pending-dot-pill">
                                      {pendingForMe} to verify
                                    </span>
                                  )}
                                </span>
                              </span>
                              <b>
                                <small className={g.balance === 0 ? "settled" : ""}>{status(g.balance)}</small>
                                {!!g.balance && (
                                  <mark className={g.balance > 0 ? "gain" : ""}>
                                    <span className="balance-amount-wrap" data-hidden={hidden ? "true" : "false"}>
                                      {money(g.balance)}
                                    </span>
                                  </mark>
                                )}
                              </b>
                              <ArrowUpRight className="group-row-arrow" />
                            </button>

                            <div className="group-menu-wrap" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                className="group-menu-trigger"
                                aria-label={`Actions for ${g.name}`}
                                aria-expanded={menuOpen}
                                aria-haspopup="menu"
                                onClick={() => setOpenMenuGroupId(menuOpen ? null : g.id)}
                              >
                                <MoreHorizontal size={17} />
                              </button>
                              <AnimatePresence>
                                {menuOpen && (
                                  <motion.div
                                    className="group-menu-pop"
                                    role="menu"
                                    variants={dropdownVariants}
                                    initial="hidden"
                                    animate="visible"
                                    exit="exit"
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="group-menu-item"
                                      onClick={() => open(g, "expenses")}
                                    >
                                      <ReceiptText /> Open expenses
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="group-menu-item"
                                      onClick={() => open(g, "repayments")}
                                    >
                                      <QrCode /> Repayments &amp; P2P QR
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      className="group-menu-item"
                                      onClick={() => openGroupChat(g)}
                                    >
                                      <MessageSquareText /> Open group chat
                                    </button>
                                    {g.inviteCode && (
                                      <button
                                        type="button"
                                        role="menuitem"
                                        className="group-menu-item"
                                        onClick={() => {
                                          navigator.clipboard?.writeText(g.inviteCode || "").catch(() => {});
                                          setOpenMenuGroupId(null);
                                          pushToast("success", `Invite code ${g.inviteCode} copied!`);
                                        }}
                                      >
                                        <Copy /> Copy code ({g.inviteCode})
                                      </button>
                                    )}
                                  </motion.div>
                                )}
                              </AnimatePresence>
                            </div>
                          </motion.div>
                        );
                      })}
                    </motion.div>
                  ) : (
                    <div className="dash-empty-card">
                      <Users size={26} style={{ color: "var(--muted)" }} />
                      <h3>{groups.length ? "No matching groups" : "No groups yet"}</h3>
                      <p>
                        {groups.length
                          ? "Try adjusting your search query or balance status filter."
                          : "Create a group for your trip, dinner, or class fund—or join an existing one with an invite code."}
                      </p>
                      <div className="dash-empty-actions">
                        {groups.length ? (
                          <button
                            type="button"
                            className="dash-confirm-cancel"
                            onClick={() => {
                              setQuery("");
                              setFilter("All");
                            }}
                          >
                            Reset filters
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="action"
                              onClick={() => openNewGroupDialog("create")}
                            >
                              <Plus /> Create group
                            </button>
                            <button
                              type="button"
                              className="dash-confirm-cancel"
                              onClick={() => openNewGroupDialog("join")}
                            >
                              Join with code
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              )}

              {tab !== 1 && (
                <section>
                  <div className="sectionTitle">
                    <h2>{tab ? "Activity timeline" : "Recent activity"}</h2>
                    {!tab && timelineItems.length > 0 && (
                      <button type="button" onClick={() => navigate(3)}>
                        View all <ArrowRight />
                      </button>
                    )}
                  </div>
                  {timelineItems.length > 0 ? (
                    renderActivityTimeline(tab ? timelineItems : timelineItems.slice(0, 5))
                  ) : (
                    <div className="dash-empty-card">
                      <ReceiptText size={24} style={{ color: "var(--muted)" }} />
                      <h3>No activity yet</h3>
                      <p>Shared expenses and repayment submissions across your groups will appear here.</p>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </motion.div>
    {!group && syncError && <button className="action" onClick={()=>refreshDashboard()}>Refresh failed · Retry</button>}
    {creating && <NewGroup invite={invite} demo={demo} close={() => {
      sessionStorage.removeItem("ambagup_invite"); setInvite(""); setCreating(false);
    }} created={item => {
      latest.current++;
      sessionStorage.removeItem("ambagup_invite"); setInvite("");
      setAccount({ ...account, groups: [item, ...groups.filter(g => g.id !== item.id)] });
      setCreating(false);
      navigate(1);
      open(item);
      pushToast("success", `Group "${item.name}" ready!`);
    }} />}
    <dialog ref={dialog} className="group-room-dialog ledgerRoom" aria-labelledby="group-title" onClose={() => {setGroup(undefined); setScanModal(prev=>({...prev,open:false}));}}>
      {group && <article>
        <div className="roomBar">
          <button aria-label="Back to dashboard" onClick={() => dialog.current?.close()}><ArrowRight /> Dashboard</button>
          <Wordmark />{privacy}
        </div>
        <div className="roomBody">
          <div className="roomHero">
            <div>
              <small>{demo ? "Sample group" : "Group room"} &nbsp; / &nbsp; {group.members} {group.members === 1 ? "member" : "members"}</small>
              <h2 id="group-title">{group.name}</h2>
              <div className="roomTotals">
                <div>Group spend<b>{display(spent / 100)}</b></div>
                <div className="roomTape">{status(group.balance)}<b>{group.balance === null ? "—" : display(group.balance)}</b></div>
              </div>
            </div>
            <div className="roomPhoto" aria-hidden="true">
              <div className={"cover " + group.biome} />
              <span>{cebu ? "CEBU • PH" : group.biome === "foodtrip" ? "FOOD" : group.biome === "class" ? "CLASS" : "TRIP"}</span>
            </div>
          </div>

          <div className="room-tabs" role="tablist" aria-label="Group Room sections">
            <button type="button" role="tab" aria-selected={roomTab === "expenses"} onClick={() => setRoomTab("expenses")}>
              <ReceiptText size={15} />Expenses
            </button>
            {account.roomTools !== false && <>
            <button type="button" role="tab" aria-selected={roomTab === "chat"} onClick={() => setRoomTab("chat")}>
              <MessageSquareText size={15} />{demo?"AI Chat":"Chat"}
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
            </>}
          </div>

          {syncError && <button className="action" onClick={()=>refreshDashboard(group.id)}>Balances may be outdated · Retry</button>}
          {feed.issue && <button className="action" onClick={feed.retry}>{feed.issue} Retry</button>}
          {roomTab === "expenses" && (
            <div className="roomColumns">
              <section className="roomReceipt">
                <div className="receiptHead"><h3>Expense ledger</h3><small>PHP / {String(group.expenses.length).padStart(2, "0")} ITEMS</small></div>
                {expenseActionError && <p className="cg-error" role="alert" style={{ marginBottom: 12 }}>{expenseActionError}</p>}
                {group.expenses.length ? (
                  <>
                    {entries(group.expenses, true)}
                    {!demo && !hidden && feed.data && group.expenses.some(e => e.edit && e.id) && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                        {group.expenses.filter(e => e.edit && e.id).map(expense => (
                          <button key={"corr-" + expense.id} className="roomSettle correctBill" aria-label={"Correct " + expense.title} onClick={() => setScanModal({ open: true, mode: "manual", roomId: group.id, roomName: group.name, correction: expense })}>
                            Correct {expense.title}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                ) : <div className="roomEmpty"><ReceiptText />No expenses yet. Add your first bill below.</div>}
                <div className="receiptFoot"><div className="dash-barcode" aria-hidden="true" /><div>Total<b>{display(spent / 100)}</b></div></div>
              </section>
              <aside className="roomAside">
                <h3>Your breakdown</h3>
                <div>You paid <b>{display(paid / 100)}</b></div>
                {demo && group.balance !== null && <div>Your share <b>{display((paid - Math.round(group.balance * 100)) / 100)}</b></div>}
                {!demo && !hidden && feed.data && <GroupActions key={group.id} room={group.id} user={account.userId} goal={goal} data={feed.data} reload={feed.retry}/>}
                {goal > 0 && (demo || hidden || !feed.data) && <div>Fund goal <b>{display(goal)}</b></div>}
                {goal > 0 && !hidden && (() => {
                  const burn = getBudgetBurnStatus(spent / 100, goal);
                  if (!burn || burn.level === "ok") return null;
                  return (
                    <div
                      style={{
                        padding: "6px 10px",
                        borderRadius: 8,
                        fontSize: 12,
                        fontWeight: 600,
                        background: burn.level === "exceeded" ? "rgba(239,68,68,0.14)" : "rgba(245,158,11,0.16)",
                        color: burn.level === "exceeded" ? "#dc2626" : "#b45309",
                      }}
                    >
                      {burn.message}
                    </div>
                  );
                })()}
                {group.inviteCode && <div>Invite code {hidden ? "••••••" :
                  <input aria-label="Invite code" readOnly value={group.inviteCode} onFocus={e => e.target.select()} />}</div>}
                {group.inviteCode && !hidden && (
                  <button
                    type="button"
                    className="ledger-manual-btn"
                    style={{ width: "100%", justifyContent: "center" }}
                    onClick={() => {
                      const url = `${window.location.origin}/join?code=${encodeURIComponent(group.inviteCode!)}`;
                      navigator.clipboard?.writeText(url).catch(() => {});
                      setCopiedCode(true);
                      setTimeout(() => setCopiedCode(false), 2000);
                    }}
                  >
                    {copiedCode ? <><Check size={14} /> Join link copied!</> : <><Copy size={14} /> Copy /join link</>}
                  </button>
                )}
                {!hidden && (
                  <button
                    type="button"
                    className="ledger-manual-btn"
                    style={{ width: "100%", justifyContent: "center" }}
                    onClick={() =>
                      downloadReceiptSummaryPng({
                        groupName: group.name,
                        memberCount: group.members,
                        totalSpent: spent / 100,
                        goalAmount: goal,
                        inviteCode: group.inviteCode,
                        expenses: group.expenses,
                      })
                    }
                  >
                    Share Summary PNG
                  </button>
                )}
                {!demo && feed.data && <>
                  <div className="roomMembers">{feed.data.members.map(m=><span key={m.id}><i>{m.name[0]}</i>{m.name}{m.role==="member"?"":" · "+m.role}</span>)}</div>
                  {!hidden && <RoomTools roomName={group.name} role={feed.data.members.find(m=>m.id===account.userId)?.role} room={group.id} reload={feed.retry} code={group.inviteCode ?? undefined} hasExpenses={!!group.expenses.length} members={feed.data.members}/>}
                </>}
                {cebu && <div className="roomMembers">
                  {["Jules (you)", "Mika", "Bea", "Kai"].map(person => <span key={person}><i>{person[0]}</i>{person}</span>)}
                </div>}
              <div className="ledger-actions">
                <button type="button" className="ledger-scan-btn" onClick={() => setScanModal({ open: true, mode: "scan", roomId: group.id, roomName: group.name })}>
                  <ScanLine />Scan Receipt
                </button>
                <button type="button" className="ledger-manual-btn" onClick={() => setScanModal({ open: true, mode: "manual", roomId: group.id, roomName: group.name })}>
                  <Plus />Add expense
                </button>
              </div>
              {account.roomTools !== false && <button className="roomSettle" onClick={() => setRoomTab("repayments")}>Settle up <ArrowRight /></button>}
              </aside>
            </div>
          )}

          {roomTab==="chat" && !demo && feed.data &&
            <RoomChat applyReactions={feed.applyReactions} key={"chat-"+group.id} room={group.id} data={feed.data} hidden={hidden} repay={card=>{setSelectedBill(card.id);setRoomTab("repayments");void refreshDashboard(group.id);}} reload={feed.retry}/>}
          {roomTab==="chat" && !hidden && !demo && feed.data && <GroupActions key={group.id} chat room={group.id} user={account.userId} goal={goal} data={feed.data} reload={feed.retry}/>}
          {roomTab !== "expenses" && hidden && <p>Show amounts to use financial tools.</p>}
          {!hidden && roomTab === "chat" && (
            <GroupAiChatPanel
              roomId={group.id}
              roomName={group.name}
              demo={demo}
              onConfirmExpense={handleConfirmExpense}
              onSwitchToManualExpense={() => setScanModal({ open: true, mode: "manual", roomId: group.id, roomName: group.name })}
            />
          )}

          {!hidden && roomTab === "repayments" && (
            <>
            {!demo&&account.userId&&feed.data&&<PaymentDetails key={group.id} room={group.id} user={account.userId} members={feed.data.members}/>}
            {feed.data && <Settlement data={feed.data}/>}
            <RepaymentsPanel
              key={"repay-" + group.id}
              initialExpenseId={selectedBill}
              roomId={group.id}
              roomName={group.name}
              amountDue={group.balance}
              expenses={group.expenses}
              returnPaymentId={paymentReturn?.roomId === group.id ? paymentReturn.paymentId : null}
              returnStatusHint={paymentReturn?.roomId === group.id ? paymentReturn.hint : null}
              demo={demo}
              onOpenProfileQr={() => openProfileDialog("gcash")}
              onRepaymentUpdated={async () => { feed.retry(); await refreshDashboard(group.id); }}
            /></>
          )}

          {!hidden && roomTab === "summary" && (
            <>
              <GroupSummaryPanel
                roomId={group.id}
                roomName={group.name}
                demo={demo}
                demoExpenses={group.expenses}
              />
              <RoomExtrasPanel
                roomId={group.id}
                roomName={group.name}
                memberCount={group.members}
                goalAmount={goal}
                inviteCode={group.inviteCode}
                expenses={group.expenses}
              />
            </>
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
              {newGroupBusy ? <><Loader2 size={15} className="dash-btn-spin" /> Creating…</> : "Create group"}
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
              {newGroupBusy ? <><Loader2 size={15} className="dash-btn-spin" /> Joining…</> : "Join group"}
            </button>
          </form>
        )}
      </div>
    </dialog>
    <ProfileSettingsModal
      open={profileOpen}
      onClose={() => setProfileOpen(false)}
      profile={resolvedProfile}
      groupsCount={groups.length}
      expensesCount={activity.length}
      initialSection={profileInitialSection}
      demo={demo}
      onSaved={handleProfileSaved}
      onSignOut={() => {
        if (demo) {
          window.location.assign("/");
        } else {
          logout();
        }
      }}
    />
    {(scanModal.roomId || group) && (
      <ReceiptScanModal
        members={feed.data?.members}
        isOpen={scanModal.open}
        initialMode={scanModal.mode}
        correction={scanModal.correction}
        roomId={scanModal.roomId || group!.id}
        roomName={scanModal.roomName || group!.name}
        demo={demo}
        onClose={() => setScanModal(prev => ({ ...prev, open: false }))}
        onConfirmExpense={handleConfirmExpense}
      />
    )}
    <ConfirmModal
      open={Boolean(confirmDeleteExpense)}
      title="Delete expense?"
      description={
        confirmDeleteExpense
          ? `Remove "${confirmDeleteExpense.title}" from ${group?.name || "this group"}? Group balances will recalculate immediately.`
          : ""
      }
      confirmLabel={expenseBusy ? "Deleting…" : "Delete expense"}
      danger
      busy={expenseBusy}
      onCancel={() => setConfirmDeleteExpense(null)}
      onConfirm={() => {
        if (confirmDeleteExpense) void handleDeleteExpense(confirmDeleteExpense.id);
      }}
    />
    <ConfirmModal
      open={confirmLogoutOpen}
      title="Sign out?"
      description="You will be signed out of AmbagUp on this browser. Your theme preference and group records stay saved."
      confirmLabel="Sign out"
      danger
      onCancel={() => setConfirmLogoutOpen(false)}
      onConfirm={() => {
        setConfirmLogoutOpen(false);
        logout();
      }}
    />
    <ToastViewport toasts={toasts} onDismiss={dismissToast} />
  </main>
  </MotionConfig>
  );
}

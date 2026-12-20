"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ArrowRight, Plus, Search, Moon, Sun, LogOut, X, LayoutGrid, ReceiptText, Users, Eye, EyeOff, ScanLine, MessageSquareText, ShieldCheck, BarChart3 } from "lucide-react";
import Wordmark from "@/components/Wordmark";
import ReceiptScanModal, { ConfirmedExpensePayload } from "@/components/ReceiptScanModal";
import GroupAiChatPanel from "@/components/GroupAiChatPanel";
import RepaymentsPanel from "@/components/RepaymentsPanel";
import GroupSummaryPanel from "@/components/GroupSummaryPanel";
import "@/components/landing.css";
import "./dashboard.css";

type Expense = { id?: string; title: string; amount: number; date: string; mine?: boolean };
type Group = { id: string; name: string; biome: string; target_amount?: number; members: number; balance: number | null; expenses: Expense[] };
type Account = { name: string; groups: Group[]; roomTools?: boolean };

const sample: Account = { name: "Jules", groups: [
  { id: "cebu", name: "Cebu weekend", biome: "beach", members: 4, balance: -840, expenses: [
    { title: "Island hopping", amount: 2400, date: "2026-12-17" },
    { title: "Food & drinks", amount: 4560, date: "2026-12-16" },
    { title: "Van rental", amount: 3200, date: "2026-12-15", mine: true },
    { title: "Villa stay", amount: 6000, date: "2026-12-14" },
  ] },
  { id: "dinner", name: "Friday dinner", biome: "foodtrip", members: 5, balance: 1200, expenses: [
    { title: "Dinner at Manam", amount: 1500, date: "2026-12-11", mine: true },
  ] },
  { id: "class", name: "Class fund", biome: "class", members: 28, balance: 0, expenses: [] },
] };

const tabs = ["Overview", "Groups", "Activity"];
const icons = [LayoutGrid, Users, ReceiptText];
const status = (n: number | null) => n === null ? "Needs review" : n < 0 ? "You owe" : n > 0 ? "You're owed" : "Settled";
const money = (n: number) => "₱" + Math.abs(n).toLocaleString("en-PH", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });

function logout() {
  localStorage.removeItem("ambagup_token");
  localStorage.removeItem("ambagup_user");
  window.location.assign("/");
}

const covers = [["beach", "Trip"], ["foodtrip", "Food"], ["class", "Class"]];

function NewGroup({ demo, close, created }: {
  demo: boolean; close: () => void; created: (group: Group) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [name, setName] = useState("");
  const [biome, setBiome] = useState("beach");
  const [goal, setGoal] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { modal.current?.showModal(); }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending.current) return;
    if (!name.trim()) return setError("Give your group a name.");
    const draft = { name: name.trim(), biome, target_amount: Number(goal) };
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      if (demo) {
        created({ ...draft, id: crypto.randomUUID(), members: 1, expenses: [], balance: 0 });
        return;
      }
      const result = await fetch("/api/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + localStorage.getItem("ambagup_token") },
        body: JSON.stringify(draft), signal: AbortSignal.timeout(15000),
      });
      const data = await result.json();
      if (!result.ok || !data.group) {
        setError(data.error || "Couldn’t create your group.");
        return;
      }
      created(data.group);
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
        <small>{demo ? "Demo · Clears on reload" : "You’ll be the first member"}</small>
        <h2 id="new-title">New group</h2>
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
        <button className="action" type="submit">{saving ? "Creating…" : demo ? "Create sample group" : "Create group"} <ArrowRight /></button>
      </fieldset>
    </form>
  </dialog>;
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
  const [creating, setCreating] = useState(false);
  const [roomTab, setRoomTab] = useState<"expenses" | "chat" | "repayments" | "summary">("expenses");
  const [scanModal, setScanModal] = useState<{ open: boolean; mode: "scan" | "manual" }>({ open: false, mode: "scan" });
  const dialog = useRef<HTMLDialogElement>(null);

  async function refreshDashboard(selectedGroupId?: string) {
    if (demo) return;
    const token = localStorage.getItem("ambagup_token");
    if (!token) return;
    const response = await fetch("/api/dashboard", {
      headers: { Authorization: "Bearer " + token },
    });
    if (response.ok) {
      const next: Account = await response.json();
      setAccount(next);
      if (selectedGroupId) {
        const updated = next.groups.find(g => g.id === selectedGroupId);
        if (updated) setGroup(updated);
      }
    }
  }

  async function handleConfirmExpense(payload: ConfirmedExpensePayload) {
    if (demo) {
      const nextExpense: Expense = {
        title: payload.title,
        amount: payload.totalAmount,
        date: payload.date,
        mine: true,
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
    fetch("/api/dashboard", {
      headers: { Authorization: "Bearer " + token }, signal: controller.signal,
    }).then(async response => {
      if (response.status === 401) {
        localStorage.removeItem("ambagup_token");
        localStorage.removeItem("ambagup_user");
        setError(signIn);
      } else if (response.ok) setAccount(await response.json());
      else throw Error();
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

  const { groups, name } = account;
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
  const open = (g: Group) => { setGroup(g); setRoomTab("expenses"); dialog.current?.showModal(); };
  const nav = <nav aria-label="Dashboard">{tabs.map((label, i) => {
    const Icon = icons[i];
    return <button key={label} aria-current={tab === i ? "page" : undefined} onClick={() => {
      navigate(i);
    }}><Icon />{label}</button>;
  })}</nav>;
  const entries = (items: Expense[]) => items.map((item, i) => {
    const owner = "group" in item ? item.group as Group : null;
    const body = <><span className="dash-paper"><ReceiptText /></span>
      <span className="desc">{item.title}<small>{owner ? owner.name + " · " : ""}{new Date(item.date).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}</small></span>
      <b>{display(item.amount)}{item.mine && <small>You paid</small>}</b></>;
    return owner ? <button className="entry" key={i} onClick={() => open(owner)}>{body}</button> : <div className="entry" key={i}>{body}</div>;
  });

  return <main className={root}>
    <header><div className="wrap">
      <a href="/" aria-label="AmbagUp home"><Wordmark /></a>{nav}
      <button aria-label="Switch theme" onClick={() => {
        localStorage.setItem("ambagup_theme", dark ? "light" : "dark"); setDark(!dark);
      }}>{dark ? <Sun /> : <Moon />}</button>
      <span className="initial">{name.slice(0,1)}</span>
      {demo ? <a className="exit" href="/">Exit demo</a> : <button aria-label="Sign out" onClick={logout}><LogOut /></button>}
    </div></header>
    <div className="wrap board" key={tab}>
      <div className="hello"><div>
        <small>{demo ? "Sample dashboard" : "My dashboard"} &nbsp; / &nbsp; PHP</small>
        <h1>{tab === 0 ? "Hi, " + name.split(" ")[0] + "." : tabs[tab]}</h1>
      </div>{tab !== 0 && privacy}<button className="action" onClick={() => setCreating(true)}><Plus />New group</button></div>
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
      <div className={tab === 0 ? "panels" : "single"}>
        {tab !== 2 && <section>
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
          {!filtered.length && <p>{groups.length ? "No matching groups." : "No groups yet. Choose New group to start your first one."}</p>}
        </section>}
        {tab !== 1 && <section>
          <div className="sectionTitle"><h2>{tab ? "All expenses" : "Recent activity"}</h2>
            {!tab && activity.length > 0 && <button onClick={() => navigate(2)}>View all <ArrowRight /></button>}
          </div>
          {activity.length ? entries(tab ? activity : activity.slice(0, 4)) : <p>No shared expenses yet.</p>}
        </section>}
      </div>
    </div>
    {creating && <NewGroup demo={demo} close={() => setCreating(false)} created={item => {
      setAccount({ ...account, groups: [item, ...groups] });
      setCreating(false);
      navigate(1);
      open(item);
    }} />}
    <dialog ref={dialog} className="group-room-dialog" aria-labelledby="group-title" onClose={() => setGroup(undefined)} onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
      {group && <article>
        <div className={"cover " + group.biome}><button aria-label="Close" onClick={() => dialog.current?.close()}><X /></button></div>
        <div className="ledger">
          <small>{group.members} {group.members === 1 ? "member" : "members"} {demo && " / Sample group"}</small><h2 id="group-title">{group.name}</h2>
          {!!group.target_amount && <p>Fund goal <b>{display(group.target_amount)}</b></p>}
          <div className="detail"><span>{status(group.balance)} <b>{!!group.balance && display(group.balance)}</b></span>
            <span>Group spend <b>{display(group.expenses.reduce((s, item) => s + item.amount, 0))}</b></span></div>

          <div className="room-tabs" role="tablist" aria-label="Group Room sections">
            <button type="button" role="tab" aria-selected={roomTab === "expenses"} onClick={() => setRoomTab("expenses")}>
              <ReceiptText size={15} />Expenses
            </button>
            {account.roomTools !== false && <>
            <button type="button" role="tab" aria-selected={roomTab === "chat"} onClick={() => setRoomTab("chat")}>
              <MessageSquareText size={15} />AI Chat
            </button>
            <button type="button" role="tab" aria-selected={roomTab === "repayments"} onClick={() => setRoomTab("repayments")}>
              <ShieldCheck size={15} />Repayments
            </button>
            <button type="button" role="tab" aria-selected={roomTab === "summary"} onClick={() => setRoomTab("summary")}>
              <BarChart3 size={15} />Summary
            </button>
            </>}
          </div>

          {roomTab === "expenses" && (
            <>
              <div className="ledger-actions">
                <button type="button" className="ledger-scan-btn" onClick={() => setScanModal({ open: true, mode: "scan" })}>
                  <ScanLine />Scan Receipt
                </button>
                <button type="button" className="ledger-manual-btn" onClick={() => setScanModal({ open: true, mode: "manual" })}>
                  <Plus />Add expense
                </button>
              </div>
              {group.expenses.length ? <>
                <div className="ledgerHeading">Expenses <span>{group.expenses.length}</span></div>
                {entries(group.expenses)}
              </> : <p>No expenses yet.</p>}
            </>
          )}

          {roomTab === "chat" && (
            <GroupAiChatPanel
              roomId={group.id}
              demo={demo}
              onConfirmExpense={handleConfirmExpense}
              onSwitchToManualExpense={() => setScanModal({ open: true, mode: "manual" })}
            />
          )}

          {roomTab === "repayments" && (
            <RepaymentsPanel
              expenses={group.expenses}
              roomId={group.id}
              demo={demo}
              onRepaymentUpdated={() => refreshDashboard(group.id)}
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
    {group && (
      <ReceiptScanModal
        isOpen={scanModal.open}
        initialMode={scanModal.mode}
        roomId={group.id}
        roomName={group.name}
        demo={demo}
        onClose={() => setScanModal(prev => ({ ...prev, open: false }))}
        onConfirmExpense={handleConfirmExpense}
      />
    )}
  </main>;
}

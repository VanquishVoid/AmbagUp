"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ArrowRight, Plus, Search, Moon, Sun, LogOut, X, LayoutGrid, ReceiptText, Users, Eye, EyeOff, ScanLine, MessageSquareText, ShieldCheck, BarChart3 } from "lucide-react";
import PaymentDetails from "./PaymentDetails";
import { Settlement, GroupActions, RoomChat, RoomTools, useActivity } from "./RoomTools";
import Wordmark from "@/components/Wordmark";
import ReceiptScanModal, { ConfirmedExpensePayload } from "@/components/ReceiptScanModal";
import GroupAiChatPanel from "@/components/GroupAiChatPanel";
import RepaymentsPanel from "@/components/RepaymentsPanel";
import GroupSummaryPanel from "@/components/GroupSummaryPanel";
import "@/components/landing.css";
import "./dashboard.css";
import "./room.css";

type Expense = { id?: string; title: string; amount: number; date: string; mine?: boolean; edit?:{revision:number;shares:Record<string,number>} };
type Group = { id: string; name: string; biome: string; target_amount?: number; targetAmount?: number; inviteCode?: string; members: number; balance: number | null; expenses: Expense[] };
type Account = { userId?:string; name: string; groups: Group[]; live?: boolean; roomTools?: boolean };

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
  const [selectedBill,setSelectedBill]=useState("");
  const [roomTab, setRoomTab] = useState<"expenses" | "chat" | "repayments" | "summary">("expenses");
  useEffect(()=>{if(roomTab!=="repayments")setSelectedBill("");},[roomTab]);
  const [scanModal, setScanModal] = useState<{ open: boolean; mode: "scan" | "manual"; correction?:Expense }>({ open: false, mode: "scan" });
  const dialog = useRef<HTMLDialogElement>(null);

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

  async function refreshDashboard(selectedGroupId?: string) {
    if (demo) return;
    const token = localStorage.getItem("ambagup_token");
    if (!token) return;
    const sequence=++latest.current;
    try {
      const response=await fetch("/api/dashboard",{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000)});
      if (response.status===401) return logout();
      if (!response.ok) throw Error();
      const next:Account=await response.json();
      if (sequence!==latest.current) return;
      setSyncError(false);
      setAccount(next);
      if (selectedGroupId) setGroup(current=>current?.id===selectedGroupId ? next.groups.find(g=>g.id===selectedGroupId) : current);
    } catch { if(sequence===latest.current) setSyncError(true); }
  }

  async function handleConfirmExpense(payload: ConfirmedExpensePayload) {
    if (demo) {
      const nextExpense: Expense = {
        title: payload.title,
        amount: payload.totalAmount,
        date: payload.date,
        mine: true,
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
  const open = (g: Group) => {
    setGroup(g);
    setRoomTab("expenses");
    dialog.current?.showModal();
    dialog.current?.scrollTo(0, 0);
  };
  const spent = group?.expenses.reduce((sum, e) => sum + Math.round(e.amount * 100), 0) ?? 0;
  const paid = group?.expenses.reduce((sum, e) => sum + (e.mine ? Math.round(e.amount * 100) : 0), 0) ?? 0;
  const cebu = demo && group?.id === "cebu";
  const goal = group?.targetAmount ?? group?.target_amount ?? 0;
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
            </>}
          </div>

          {syncError && <button className="action" onClick={()=>refreshDashboard(group.id)}>Balances may be outdated · Retry</button>}
          {feed.issue && <button className="action" onClick={feed.retry}>{feed.issue} Retry</button>}
          {roomTab === "expenses" && (
            <div className="roomColumns">
              <section className="roomReceipt">
                <div className="receiptHead"><h3>Expense ledger</h3><small>PHP / {String(group.expenses.length).padStart(2, "0")} ITEMS</small></div>
                {group.expenses.length ? group.expenses.map((expense, i) =>
                  <div className="roomLine" key={expense.id ?? i}>
                    <small>{String(i + 1).padStart(2, "0")}</small>
                    <div>{expense.title}<small>{expense.mine ? "You paid · " : ""}{new Date(expense.date).toLocaleDateString("en-PH",{day:"numeric",month:"short",year:"numeric"})}</small>
                    {!demo&&!hidden&&expense.edit&&expense.id&&feed.data&&<button className="roomSettle correctBill" aria-label={"Correct "+expense.title} onClick={()=>setScanModal({open:true,mode:"manual",correction:expense})}>Correct bill</button>}</div>
                    <b>{display(expense.amount)}</b>
                  </div>) : <div className="roomEmpty"><ReceiptText />No expenses yet. Add your first bill below.</div>}
                <div className="receiptFoot"><div className="dash-barcode" aria-hidden="true" /><div>Total<b>{display(spent / 100)}</b></div></div>
              </section>
              <aside className="roomAside">
                <h3>Your breakdown</h3>
                <div>You paid <b>{display(paid / 100)}</b></div>
                {demo && group.balance !== null && <div>Your share <b>{display((paid - Math.round(group.balance * 100)) / 100)}</b></div>}
                {!demo && !hidden && feed.data && <GroupActions key={group.id} room={group.id} user={account.userId} goal={goal} data={feed.data} reload={feed.retry}/>}
                {goal > 0 && (demo || hidden || !feed.data) && <div>Fund goal <b>{display(goal)}</b></div>}
                {group.inviteCode && <div>Invite code {hidden ? "••••••" :
                  <input aria-label="Invite code" readOnly value={group.inviteCode} onFocus={e => e.target.select()} />}</div>}
                {!demo && feed.data && <>
                  <div className="roomMembers">{feed.data.members.map(m=><span key={m.id}><i>{m.name[0]}</i>{m.name}{m.role==="member"?"":" · "+m.role}</span>)}</div>
                  {!hidden && <RoomTools roomName={group.name} role={feed.data.members.find(m=>m.id===account.userId)?.role} room={group.id} reload={feed.retry} code={group.inviteCode} hasExpenses={!!group.expenses.length} members={feed.data.members}/>}
                </>}
                {cebu && <div className="roomMembers">
                  {["Jules (you)", "Mika", "Bea", "Kai"].map(person => <span key={person}><i>{person[0]}</i>{person}</span>)}
                </div>}
              <div className="ledger-actions">
                <button type="button" className="ledger-scan-btn" onClick={() => setScanModal({ open: true, mode: "scan" })}>
                  <ScanLine />Scan Receipt
                </button>
                <button type="button" className="ledger-manual-btn" onClick={() => setScanModal({ open: true, mode: "manual" })}>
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
              demo={demo}
              onConfirmExpense={handleConfirmExpense}
              onSwitchToManualExpense={() => setScanModal({ open: true, mode: "manual" })}
            />
          )}

          {!hidden && roomTab === "repayments" && (
            <>
            {!demo&&account.userId&&feed.data&&<PaymentDetails key={group.id} room={group.id} user={account.userId} members={feed.data.members}/>}
            {feed.data && <Settlement data={feed.data}/>}
            <RepaymentsPanel key={"repay-"+group.id} initialExpenseId={selectedBill}
              expenses={group.expenses}
              roomId={group.id}
              demo={demo}
              onRepaymentUpdated={() => {feed.retry();return refreshDashboard(group.id);}}
            /></>
          )}

          {!hidden && roomTab === "summary" && (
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
        members={feed.data?.members}
        isOpen={scanModal.open}
        initialMode={scanModal.mode}
        correction={scanModal.correction}
        roomId={group.id}
        roomName={group.name}
        demo={demo}
        onClose={() => setScanModal(prev => ({ ...prev, open: false }))}
        onConfirmExpense={handleConfirmExpense}
      />
    )}
  </main>;
}

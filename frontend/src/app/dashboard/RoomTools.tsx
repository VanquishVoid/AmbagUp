import { liquidationReport, exportCsv } from "./reports";
import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";

export type Member = { id: string; name: string; role: string };
type Card = {
  id: string;
  title: string;
  payer: string;
  amount: number;
  due: number;
  remaining: number;
  created_at: string;
};
const peso = (v: number) =>
  "₱" + v.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
type Activity = {
  cards: Card[];
  dues: Pick<Card, "id" | "title" | "payer" | "due">[];
  badges: Record<string, string[]>;
  reactions: { message: string; emoji: string; count: number; mine: boolean }[];
  plan: { minimum: boolean; transfers: { from: string; to: string; amount: number }[] } | null;
  pot: number;
  contributions: { id: string; name: string; amount: number }[];
  polls: { id: string; question: string; yes: number; no: number; mine: boolean | null }[];
  members: Member[];
  messages: { id: string; name: string; text: string; created_at: string }[];
};
type Expense = {
  id?: string;
  title: string;
  date: string;
  amount: number;
  payer?: string;
  splits?: Record<string, number>;
};

export function useActivity(room?: string, live?: boolean) {
  const [result, setResult] = useState<{ room: string; data: Activity }>();
  const [issue, setIssue] = useState("");
  const [revision, reload] = useState(0);
  useEffect(() => {
    setIssue("");
    if (!room) return;
    const token = localStorage.getItem("ambagup_token");
    let active = true,
      sequence = 0;
    const refresh = async () => {
      if (document.hidden) return;
      const request = ++sequence;
      try {
        const res = await fetch("/api/rooms/" + encodeURIComponent(room) + "/activity", {
          headers: { Authorization: "Bearer " + token },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (active && request === sequence) {
          setResult({ room, data });
          setIssue("");
        }
      } catch {
        if (active && request === sequence) {
          setIssue("Couldn’t sync this room.");
          setResult(undefined);
        }
      }
    };
    void refresh();
    let disconnect: (() => void) | undefined;
    if (live)
      void import("socket.io-client").then(({ io }) => {
        if (!active) return;
        const socket = io({
          auth: { token, roomId: room },
          addTrailingSlash: false,
          transports: ["polling"],
          reconnectionAttempts: 3,
        });
        socket.on("disconnect", (reason) => {
          if (active && reason === "io server disconnect") socket.connect();
        });
        let pending: ReturnType<typeof setTimeout> | undefined;
        socket
          .on("room_changed", () => {
            if (!pending)
              pending = setTimeout(() => {
                pending = undefined;
                void refresh();
              }, 850);
          })
          .on("connect", refresh);
        disconnect = () => {
          clearTimeout(pending);
          socket.disconnect();
        };
      });
    const timer = setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      disconnect?.();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [room, live, revision]);
  const applyReactions = (reactions: Activity["reactions"]) =>
    setResult((old) => (old && old.room === room ? { ...old, data: { ...old.data, reactions } } : old));
  return {
    applyReactions,
    data: result?.room === room ? result?.data : undefined,
    issue,
    retry: () => reload((n) => n + 1),
  };
}

export function Settlement({ data }: { data: Activity }) {
  const name = (id: string) => data.members.find((m) => m.id === id)?.name ?? "Former member";
  const awards = data.members.filter((m) => data.badges[m.id]?.length);
  return (
    <section className="settlement" aria-label="Settlement suggestions">
      <h3>Who pays whom</h3>
      {data.plan &&
        (data.dues.length ? (
          <details open>
            <summary>Your unpaid bills ({data.dues.length})</summary>
            {data.dues.map((d) => (
              <div className="transfer" key={d.id}>
                <span>
                  {d.title} → {name(d.payer)}
                </span>
                <strong>{peso(d.due)}</strong>
              </div>
            ))}
          </details>
        ) : (
          <p>You have no unpaid shares.</p>
        ))}
      {!data.plan ? (
        <p>Check the ledger before settling. A complete plan is unavailable.</p>
      ) : data.plan.transfers.length ? (
        <>
          <small>
            {data.plan.minimum ? "Minimum transfers" : "Estimated transfers"} · Comparison only. Netting can
            change payees. Repay the original bills.
          </small>
          {data.plan.transfers.map((t, i) => (
            <div className="transfer" key={i}>
              <span>
                {name(t.from)} → {name(t.to)}
              </span>
              <strong>{peso(t.amount)}</strong>
            </div>
          ))}
        </>
      ) : (
        <p>
          {data.cards.length
            ? "Net balances are zero. Check individual bills for offsetting shares."
            : "No shared bills yet."}
        </p>
      )}
      {!!awards.length && (
        <details>
          <summary>Reliability badges</summary>
          {awards.map((m) => (
            <p key={m.id}>
              <b>{m.name}</b> · {data.badges[m.id].join(" · ")}
            </p>
          ))}
          <small>
            Early Bird Payer · Full share submitted within 24 hours and verified. Treasurer MVP · Verified
            repayments on three bills. 100% Settled · All assigned debts paid.
          </small>
        </details>
      )}
    </section>
  );
}

function useTyping(room: string) {
  const [names, setNames] = useState<string[]>([]);
  const last = useRef(0);
  const endpoint = "/api/rooms/" + encodeURIComponent(room) + "/typing";
  function signal(active: boolean) {
    if (active ? Date.now() - last.current < 3000 : !last.current) return;
    last.current = active ? Date.now() : 0;
    void fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + localStorage.getItem("ambagup_token"),
      },
      body: JSON.stringify({ active }),
      signal: AbortSignal.timeout(3000),
    }).catch(() => {});
  }
  useEffect(() => {
    let mounted = true;
    const check = async () => {
      if (document.hidden) {
        signal(false);
        setNames([]);
        return;
      }
      try {
        const res = await fetch(endpoint, {
          headers: { Authorization: "Bearer " + localStorage.getItem("ambagup_token") },
          signal: AbortSignal.timeout(1800),
        });
        const result = res.ok ? await res.json() : null;
        if (mounted) setNames(result?.typing ?? []);
      } catch {
        if (mounted) setNames([]);
      }
    };
    void check();
    const timer = setInterval(check, 2000);
    document.addEventListener("visibilitychange", check);
    return () => {
      mounted = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      signal(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);
  return { names, signal };
}

export function RoomChat({
  room,
  data,
  hidden,
  repay,
  applyReactions,
  reload,
}: {
  room: string;
  applyReactions: (reactions: Activity["reactions"]) => void;
  data: Activity;
  hidden: boolean;
  repay: (card: Card) => void;
  reload: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef("");
  const typing = useTyping(room);
  const [reacting, setReacting] = useState(false);
  const stream = [...data.messages, ...(hidden ? [] : data.cards)]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(-60);
  async function react(message: string, emoji: string, enabled: boolean) {
    setReacting(true);
    try {
      const res = await fetch("/api/rooms/" + encodeURIComponent(room) + "/activity", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + localStorage.getItem("ambagup_token"),
        },
        body: JSON.stringify({ kind: "reaction", message, emoji, enabled }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw Error();
      applyReactions((await res.json()).reactions);
      setError("");
      reload();
    } catch {
      setError("Reaction not confirmed. Refresh to check.");
    } finally {
      setReacting(false);
    }
  }
  return (
    <section className="liveChat">
      <h3>Group chat</h3>
      <div role="log" aria-label="Recent messages">
        {!stream.length && <p>No messages yet.</p>}
        {stream.map((m) =>
          "payer" in m ? (
            <article className="chatBill" key={"bill" + m.id}>
              <small>
                {data.members.find((p) => p.id === m.payer)?.name} paid ·{" "}
                {new Date(m.created_at).toLocaleDateString("en-PH")}
              </small>
              <strong>
                {m.title} · {peso(m.amount)}
              </strong>
              <details>
                <summary>{m.remaining ? peso(m.remaining) + " outstanding" : "Settled"}</summary>
                <span>Your remaining share · {peso(m.due)}</span>
              </details>
              {m.due > 0 && (
                <button type="button" onClick={() => repay(m)}>
                  Repay {peso(m.due)}
                </button>
              )}
            </article>
          ) : (
            <div key={m.id}>
              <p>
                <b>{m.name}</b>{" "}
                <small>
                  {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </small>
                <br />
                {m.text}
              </p>
              <div className="reactions">
                {[
                  ["like", "👍"],
                  ["heart", "❤️"],
                  ["laugh", "😂"],
                ].map(([emoji, icon]) => {
                  const r = data.reactions.find((x) => x.message === m.id && x.emoji === emoji);
                  return (
                    <button
                      key={emoji}
                      aria-label={emoji + " reaction, " + (r?.count ?? 0)}
                      aria-pressed={!!r?.mine}
                      disabled={reacting}
                      onClick={() => react(m.id, emoji, !r?.mine)}
                    >
                      {icon} {r?.count || ""}
                    </button>
                  );
                })}
              </div>
            </div>
          ),
        )}
      </div>
      <small role="status">
        {typing.names.length
          ? typing.names.join(", ") + (typing.names.length === 1 ? " is typing…" : " are typing…")
          : ""}
      </small>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !text.trim()) return;
          typing.signal(false);
          request.current ||= crypto.randomUUID();
          setBusy(true);
          try {
            const res = await fetch("/api/rooms/" + encodeURIComponent(room) + "/activity", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer " + localStorage.getItem("ambagup_token"),
              },
              body: JSON.stringify({ text, requestId: request.current }),
              signal: AbortSignal.timeout(10000),
            });
            if (!res.ok) throw Error();
            setError("");
            setText("");
            request.current = "";
            reload();
          } catch {
            setError("Message not confirmed. Send again to retry.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <input
          aria-label="Message"
          maxLength={1000}
          onBlur={() => typing.signal(false)}
          placeholder="Write a message"
          disabled={busy}
          value={text}
          onChange={(e) => {
            typing.signal(!!e.target.value.trim());
            setText(e.target.value);
            request.current = "";
          }}
        />
        <button className="action" disabled={busy || !text.trim()}>
          {busy ? "Sending…" : "Send"}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function RoomTools({
  roomName,
  role,
  room,
  reload,
  code,
  hasExpenses,
  members,
}: {
  roomName: string;
  role?: string;
  room: string;
  reload: () => void;
  code?: string;
  hasExpenses: boolean;
  members: Member[];
}) {
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  async function changeRole(member: Member) {
    const enabled = member.role !== "treasurer";
    if (
      !window.confirm(
        enabled
          ? "Allow " + member.name + " to approve other members’ repayments?"
          : "Remove " + member.name + " as treasurer?",
      )
    )
      return;
    setSaving(true);
    try {
      const res = await fetch("/api/rooms/" + encodeURIComponent(room) + "/treasurer", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + localStorage.getItem("ambagup_token"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ member: member.id, enabled }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw Error();
      setNotice("Member role saved.");
      reload();
    } catch {
      setNotice("Couldn’t confirm the role. Refresh to check.");
    } finally {
      setSaving(false);
    }
  }
  const link = location.origin + "/dashboard#join=" + encodeURIComponent(code || "");
  async function download(print = false, full = false) {
    const preview = print ? window.open("about:blank", "_blank") : null;
    if (print && !preview) return setNotice("Allow a new tab for the printable report.");
    if (preview) {
      preview.opener = null;
      preview.document.body.textContent = "Loading expenses…";
    }
    setSaving(true);
    setNotice("");
    try {
      const res = await fetch(
        "/api/rooms/" + encodeURIComponent(room) + (full ? "/liquidation" : "/export"),
        {
          headers: { Authorization: "Bearer " + localStorage.getItem("ambagup_token") },
          signal: AbortSignal.timeout(12000),
        },
      );
      if (res.status === 413) {
        preview?.close();
        if (full) return setNotice("Report limit reached. Check bill, payment and contribution counts.");
        return setNotice("Export supports up to 2,000 bills.");
      }
      if (!res.ok) throw Error();
      if (full) liquidationReport(roomName, await res.json(), preview);
      else exportRows(await res.json(), preview);
    } catch {
      preview?.close();
      setNotice("Couldn’t export. Check your access and try again.");
    } finally {
      setSaving(false);
    }
  }
  function exportRows(expenses: Expense[], preview: Window | null) {
    const ids = new Set(members.map((m) => m.id));
    for (const expense of expenses) {
      const shares = Object.entries(expense.splits || {});
      if (
        !shares.length ||
        shares.some(([, v]) => typeof v !== "number" || v < 0) ||
        shares.reduce((sum, [, v]) => sum + Math.round(v * 100), 0) !== Math.round(expense.amount * 100)
      ) {
        preview?.close();
        setNotice("Check the split totals before exporting.");
        return;
      }
      shares.forEach(([id]) => ids.add(id));
      if (expense.payer) ids.add(expense.payer);
    }
    const columns = [...ids];
    const name = (id?: string) =>
      members.find((m) => m.id === id)?.name || "Former member " + (columns.indexOf(id || "") + 1);
    const rows = [
      ["Date", "Expense", "Paid by", "Total PHP", ...columns.map((id) => name(id) + " share PHP")],
      ...expenses.map((e) => [
        e.date.slice(0, 10),
        e.title,
        name(e.payer),
        e.amount.toFixed(2),
        ...columns.map((id) => (e.splits?.[id] ?? 0).toFixed(2)),
      ]),
    ];
    if (preview) {
      const doc = preview.document;
      doc.title = "AmbagUp expense report";
      doc.body.replaceChildren();
      const style = doc.createElement("style");
      style.textContent =
        "body{font:15px/1.5 system-ui;margin:5%;color:#161911}article{break-inside:avoid;border-top:1px solid #888;padding:12px 0;overflow-wrap:anywhere}h2{margin:0;font-size:17px}button{padding:12px 20px}@media print{button{display:none}}";
      doc.head.append(style);
      const heading = doc.createElement("h1");
      heading.textContent = "AmbagUp · " + roomName;
      const summary = doc.createElement("p");
      summary.textContent =
        "Expense report · " +
        expenses.length +
        " bills · PHP " +
        (expenses.reduce((sum, e) => sum + Math.round(e.amount * 100), 0) / 100).toFixed(2) +
        " · Before repayments";
      const print = doc.createElement("button");
      print.textContent = "Print or save as PDF";
      print.onclick = () => preview.print();
      doc.body.append(heading, summary, print);
      for (const [date, title, payer, total, ...shares] of rows.slice(1)) {
        const article = doc.createElement("article");
        const h = doc.createElement("h2");
        h.textContent = title + " · PHP " + total;
        const line = doc.createElement("div");
        line.textContent = date + " · Paid by " + payer;
        article.append(h, line, shares.map((share, i) => name(columns[i]) + ": " + share).join(" · "));
        doc.body.append(article);
      }
      return;
    }
    exportCsv(rows, "ambagup-expenses.csv");
  }
  return (
    <>
      {code && (
        <details className="inviteTools">
          <summary>Share invite link or QR</summary>
          <QRCodeSVG title="Group invitation" value={link} size={144} marginSize={3} />
          <input aria-label="Invitation link" readOnly value={link} onFocus={(e) => e.target.select()} />
          <button
            className="roomSettle"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setNotice("Link copied.");
              } catch {
                setNotice("Select the link above and copy it.");
              }
            }}
          >
            Copy invite link
          </button>
        </details>
      )}
      {role === "owner" && members.length > 1 && (
        <details className="inviteTools">
          <summary>Manage treasurers</summary>
          {members
            .filter((m) => m.role !== "owner")
            .map((m) => (
              <button className="roomSettle" disabled={saving} key={m.id} onClick={() => changeRole(m)}>
                {m.role === "treasurer" ? "Remove treasurer" : "Make treasurer"} · {m.name}
              </button>
            ))}
        </details>
      )}
      <small role="status">{notice}</small>
      {(role === "owner" || role === "treasurer") && (
        <>
          <button className="roomSettle" disabled={saving} onClick={() => download(false, true)}>
            Liquidation · CSV
          </button>
          <button className="roomSettle" disabled={saving} onClick={() => download(true, true)}>
            Liquidation · PDF
          </button>
        </>
      )}
      {hasExpenses && (role === "owner" || role === "treasurer") && (
        <>
          {" "}
          <button className="roomSettle" disabled={saving} onClick={() => download()}>
            Export expenses · CSV
          </button>
          <button className="roomSettle" disabled={saving} onClick={() => download(true)}>
            Print expenses · PDF
          </button>
        </>
      )}
    </>
  );
}

export function GroupActions({
  data,
  room,
  user,
  goal,
  reload,
  chat = false,
}: {
  data: Activity;
  room: string;
  user?: string;
  goal: number;
  reload: () => void;
  chat?: boolean;
}) {
  const [member, setMember] = useState("");
  const [amount, setAmount] = useState("");
  const [question, setQuestion] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const manager = data.members.some((m) => m.id === user && ["owner", "treasurer"].includes(m.role));
  const pesos = (n: number) => "₱" + n.toLocaleString("en-PH", { maximumFractionDigits: 2 });
  async function post(action: { kind: string; [key: string]: unknown }, success: string) {
    if (busy) return;
    const payload = JSON.stringify(action);
    const storage = "ambagup:pending:" + user + ":" + room + ":" + action.kind;
    setBusy(true);
    setNotice("Saving…");
    try {
      const pending = JSON.parse(sessionStorage.getItem(storage) || "null");
      const key = pending?.payload === payload ? pending.key : crypto.randomUUID();
      sessionStorage.setItem(storage, JSON.stringify({ payload, key }));
      const response = await fetch("/api/rooms/" + encodeURIComponent(room) + "/activity", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + localStorage.getItem("ambagup_token"),
        },
        body: JSON.stringify({ ...action, requestId: key }),
        signal: AbortSignal.timeout(10000),
      });
      const result = await response.json();
      if (!response.ok) {
        setNotice(result.error?.message || "Couldn’t save. Reload to check.");
        return;
      }
      sessionStorage.removeItem(storage);
      setNotice(success);
      if (action.kind === "contribution") setAmount("");
      if (action.kind === "poll") setQuestion("");
      reload();
    } catch {
      setNotice("Couldn’t confirm the save. Retry without changing your entry.");
    } finally {
      setBusy(false);
    }
  }
  if (!chat && goal <= 0) return null;
  return (
    <section className="groupActions" aria-label={chat ? "Group polls" : "Money pot"}>
      {chat ? (
        <>
          <h3>Quick polls</h3>
          {data.polls.map((p) => (
            <div key={p.id}>
              <strong>{p.question}</strong>
              <div className="ballot">
                {[true, false].map((yes) => (
                  <button
                    key={String(yes)}
                    type="button"
                    disabled={busy}
                    aria-pressed={p.mine === yes}
                    onClick={() => post({ kind: "vote", poll: p.id, yes }, "Vote saved.")}
                  >
                    {yes ? "Yes" : "No"} · {yes ? p.yes : p.no}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void post({ kind: "poll", question }, "Poll posted.");
            }}
          >
            <input
              required
              aria-label="Poll question"
              placeholder="Ask a yes or no question"
              maxLength={140}
              value={question}
              disabled={busy}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button disabled={busy || !question.trim()}>Post poll</button>
          </form>
          {manager && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (confirm("Post a friendly reminder in this chat to check outstanding balances?"))
                  void post({ kind: "reminder" }, "Reminder posted in chat.");
              }}
            >
              Remind group to settle
            </button>
          )}
        </>
      ) : (
        <>
          <h3>Money pot</h3>
          <strong>
            {pesos(data.pot)} of {pesos(goal)}
          </strong>
          <progress aria-label="Fund progress" value={data.pot} max={goal} />
          {data.contributions.map((c) => (
            <p key={c.id}>
              {c.name} · {pesos(c.amount)}
            </p>
          ))}
          {data.pot >= goal ? (
            <p>Goal reached</p>
          ) : (
            manager && (
              <details>
                <summary>Record contribution</summary>
                <small>Record funds already received. This won’t transfer money or settle a bill.</small>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const person = data.members.find((m) => m.id === member);
                    if (
                      person &&
                      confirm("Record " + pesos(Number(amount)) + " received from " + person.name + "?")
                    )
                      void post(
                        { kind: "contribution", member, amount: Number(amount) },
                        "Contribution recorded.",
                      );
                  }}
                >
                  <select
                    aria-label="Contributor"
                    required
                    disabled={busy}
                    value={member}
                    onChange={(e) => setMember(e.target.value)}
                  >
                    <option value="">Choose member</option>
                    {data.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input
                    required
                    disabled={busy}
                    aria-label="Contribution amount"
                    placeholder="Amount in PHP"
                    type="number"
                    min="0.01"
                    step="0.01"
                    max={(goal - data.pot).toFixed(2)}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                  <button disabled={busy}>Save contribution</button>
                </form>
              </details>
            )
          )}
        </>
      )}
      <small role="status">{notice}</small>
    </section>
  );
}

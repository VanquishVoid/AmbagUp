"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowRight, ArrowUpRight, Minus, Plus, X } from "lucide-react";
import { motion, useReducedMotion } from "framer-motion";
import AuthModal, { AuthUser } from "./AuthModal";
import GroupInvite from "./GroupInvite";
import Wordmark from "./Wordmark";
import ReceiptTransition from "./ReceiptTransition";
import "./landing.css";

const expenses = [
  ["Stay (2 nights)", 6000],
  ["Van rental", 3200],
  ["Food & drinks", 4560],
  ["Island hopping", 2400],
] as const;
const total = expenses.reduce((sum, [, price]) => sum + price, 0);
const pesos = (amount: number) =>
  "₱" + amount.toLocaleString("en-PH", { maximumFractionDigits: 2 });

function Brand() {
  return (
    <a className="brand" href="#home" aria-label="AmbagUp home">
      <Wordmark />
    </a>
  );
}

// Joined strips hinge along their shared edge, starting at the top of the roll.
function PaperFold({ index = 0 }: { index?: number }) {
  return (
    <div className="fold" style={{
      backgroundPosition: "center " + (index * 100 / 15) + "%",
      animationDelay: index * 38 + "ms",
    }}>
      {index < 15 && <PaperFold index={index + 1} />}
    </div>
  );
}

function Artwork() {
  const reduced = useReducedMotion();
  const [rolling, setRolling] = useState(true);
  useEffect(() => {
    const finish = window.setTimeout(() => setRolling(false), 1450);
    return () => window.clearTimeout(finish);
  }, []);
  return (
    <div className="artwork" aria-hidden="true">
      <svg width="0" height="0" className="absolute">
        <defs>
          <filter id="cutout" colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncA type="linear" slope="6" intercept="-4.6" />
            </feComponentTransfer>
          </filter>
        </defs>
      </svg>
      <motion.div className="paper" initial={reduced ? false : { y: "-65%", rotate: -20 }}
        animate={{ y: "0%", rotate: 0 }} transition={{ type: "spring", stiffness: 78, damping: 13, mass: 0.85 }}>
        {rolling && !reduced && <div className="roll"><PaperFold /></div>}
        <img src="/hero/cebu.webp" fetchPriority="high" alt="" width="1254" height="1254" />
      </motion.div>
      <ReceiptTransition />
      {["ten", "five", "spark", "spark"].map((name, index) => (
        <div className={"charm charm-" + index} key={index}>
          <img src={"/hero/" + name + ".webp"} width="460" height="460" alt="" />
        </div>
      ))}
    </div>
  );
}

const names = ["Mika", "Jules", "Kai", "Bea", "Pat", "Sam", "Nico", "Cris", "Alex", "Jo",
  "Gio", "May", "Rae", "Luis", "Dani", "Jem", "Carlo", "Zia", "Ian", "Gab"];

// Keep balances in centavos. Assign any remainder to the first members in order.
function getTransfers(people: number, payers: number[]) {
  const share = Math.floor(total * 100 / people);
  const remainder = total * 100 % people;
  const balances = Array.from({ length: people }, (_, i) =>
    -share - (i < remainder ? 1 : 0)
  );
  expenses.forEach(([, price], i) => {
    balances[payers[i]] += price * 100;
  });

  const transfers = [];
  let to = 0;
  for (let from = 0; from < people; from++) {
    while (balances[from] < 0) {
      while (balances[to] <= 0) to++;
      const amount = Math.min(-balances[from], balances[to]);
      transfers.push({ from: names[from], to: names[to], amount });
      balances[from] += amount;
      balances[to] -= amount;
    }
  }
  return transfers;
}

function Settlement({ people, payers, start }: {
  people: number;
  payers: number[];
  start: (size: number) => void;
}) {
  const transfers = getTransfers(people, payers);
  const [done, setDone] = useState<number[]>([]);
  const reduced = useReducedMotion();
  const ticket = useRef<HTMLDivElement>(null);
  const remaining = transfers.reduce((sum, transfer, i) =>
    done.includes(i) ? sum : sum + transfer.amount, 0);
  const complete = remaining === 0;

  // Print once. Editing the split should never hide the controls again.
  useEffect(() => {
    const paper = ticket.current!;
    if (reduced || !("IntersectionObserver" in window) || paper.getBoundingClientRect().top < window.innerHeight) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      paper.classList.add("issued");
      observer.disconnect();
    }, { rootMargin: "0px 0px -8% 0px" });
    observer.observe(paper);
    return () => observer.disconnect();
  }, [reduced]);

  // Wait for the last coin to land. Undo and reset cancel the celebration.
  useEffect(() => {
    if (!complete || reduced) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const { default: confetti } = await import("canvas-confetti");
      if (cancelled || !ticket.current) return;
      const rect = ticket.current.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) return;
      confetti({
        particleCount: 64, spread: 94, startVelocity: 32, gravity: 1.15,
        colors: ["#b5dd00", "#151515", "#f6ba35", "#c5c7c9"],
        origin: { x: (rect.left + rect.width / 2) / window.innerWidth,
          y: Math.min(.92, (rect.bottom - 60) / window.innerHeight) },
        disableForReducedMotion: true,
      });
    }, 820);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [complete, reduced]);

  function toggle(index: number) {
    if (done.includes(index)) {
      setDone(done.filter(i => i !== index));
      return;
    }
    setDone([...done, index]);
  }

  return (
    <section id="settle" className="settlement" data-complete={complete}>
      <div className="settle-copy">
        <p className="eyebrow">CEBU / SAMPLE TRIP</p>
        <h2>Settle up.</h2>
        <p>Tap a transfer to mark it paid. This demo uses sample expenses and moves no money.</p>
        <a href="#split">Change who paid ↑</a>
      </div>
      <div className="payments">
        <div className="printer" ref={ticket}>
          <div className="ticket">
            <div className="payment-status" role="status">
              <span>{complete ? "All settled!" : "Who owes whom"}</span>
              <span>{done.length} / {transfers.length} paid</span>
            </div>
            <div className="payment-track">
              <div style={{ width: (complete ? 100 : done.length / transfers.length * 100) + "%" }} />
            </div>
            {transfers.map(({ from, to, amount }, i) => {
              const paid = done.includes(i);
              return (
                <label className="payment" key={from + to}>
                  <input type="checkbox" checked={paid} onChange={() => toggle(i)} />
                  <span>{from}</span>
                  <span className="sr-only">pays</span>
                  <span className="coin-path" aria-hidden="true">
                    <ArrowRight />
                    {paid && <i className="flying-coin" />}
                  </span>
                  <span>{to}</span>
                  <strong>{pesos(amount / 100)}</strong>
                </label>
              );
            })}
            <div className="balance-line">
              <span>Left to settle</span>
              <strong key={remaining}>{pesos(remaining / 100)}</strong>
            </div>
            <div className="ticket-end" aria-hidden="true">
              <div className="barcode" />
              <span>CEB • {people} PEOPLE</span>
              {complete && <b>Paid in full</b>}
            </div>
          </div>
        </div>
        <div className="settle-actions">
          <button className="fund-button" onClick={() => start(people)}>Start a fund <ArrowUpRight /></button>
          {done.length > 0 && <button onClick={() => setDone([])}>Reset payments</button>}
        </div>
      </div>
    </section>
  );
}

function Breakdown({ start }: { start: (size: number) => void }) {
  const [people, setPeople] = useState(4);
  const [payers, setPayers] = useState([0, 1, 2, 3]);
  function resizeGroup(size: number) {
    setPeople(size);
    setPayers(payers.map(id => id < size ? id : 0));
  }
  const share = Math.floor(total * 100 / people);
  const extra = total * 100 % people;

  return (
    <>
      <section className="story" id="split">
        <div className="split-stage">
          <div className="split-copy">
            <p className="eyebrow">CEBU / SAMPLE TRIP</p>
            <h2>Split it<br />your way.</h2>
            <p>Choose your group size and who paid each bill.</p>
            <div className="stepper">
              <button aria-label="Remove one person" disabled={people <= 2} onClick={() => resizeGroup(people - 1)}><Minus /></button>
              <span>{people} people</span>
              <button aria-label="Add one person" disabled={people >= 20} onClick={() => resizeGroup(people + 1)}><Plus /></button>
            </div>
            <div role="status" className="share">
              <b>{pesos(share / 100)}</b> per person
              {extra > 0 && <small>{extra} {extra === 1 ? "person pays" : "people pay"} one centavo more to cover rounding.</small>}
            </div>
            <a className="fund-button" href="#settle">See who owes whom <ArrowDown /></a>
          </div>
          <div className="slips">
            {expenses.map(([name, price], i) => (
              <div key={name} className="slip-frame" style={{ "--index": i } as React.CSSProperties}>
                <div className="slip">
                  <span>0{i + 1}</span>
                  <div>
                    {name}
                    <label>Paid by
                      <select aria-label={"Who paid for " + name} value={payers[i]}
                        onChange={e => setPayers(payers.map((id, row) => row === i ? Number(e.target.value) : id))}>
                        {names.slice(0, people).map((person, id) => <option key={person} value={id}>{person}</option>)}
                      </select>
                    </label>
                  </div>
                  <strong>{pesos(price)}</strong>
                </div>
              </div>
            ))}
            <div className="slip-frame" style={{ "--index": 4 } as React.CSSProperties}>
              <div className="slip sum">Total <strong>{pesos(total)}</strong></div>
            </div>
          </div>
        </div>
      </section>
      <Settlement key={people + ":" + payers.join(",")} people={people} payers={payers} start={start} />
    </>
  );
}

function FundPreview({ close, size }: { close: () => void; size: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("Cebu weekend");
  const [goal, setGoal] = useState(String(total));
  const [count, setCount] = useState(String(size));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    try {
      const draft = JSON.parse(localStorage.getItem("ambagup_draft") || "null");
      if (draft) {
        setName(draft.name);
        setGoal(draft.goal);
        setCount(draft.count);
      }
    } catch { /* A new draft still works without storage. */ }
  }, []);
  return (
    <dialog className="draft" ref={dialog} onClose={close}>
      <button className="dismiss" onClick={close} aria-label="Close"><X /></button>
      <h2>{saved ? "Draft saved" : "Start a fund"}</h2>
      <p>Local draft only. Sharing and payments aren’t available yet.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        try {
          localStorage.setItem("ambagup_draft", JSON.stringify({ name, goal, count }));
          window.dispatchEvent(new Event("ambagup:draft"));
          setSaved(true);
        } catch { setError(true); }
      }} onChange={() => setSaved(false)}>
        <label>Fund name<input required pattern=".*\S.*" maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Goal (₱)<input required type="number" min="1" max="999999999" step="0.01" value={goal} onChange={e => setGoal(e.target.value)} /></label>
        <label>People<input required type="number" min="2" max="1000" value={count} onChange={e => setCount(e.target.value)} /></label>
        <p>Estimated share <b>{Number(count) > 0 ? pesos(Number(goal) / Number(count)) : "—"}</b></p>
        {error && <p role="alert">Couldn’t save. Check your browser storage settings.</p>}
        <button className="fund-button" type="submit" disabled={saved}>{saved ? "Saved on this device" : "Save draft"}</button>
      </form>
    </dialog>
  );
}

export default function LandingPage() {
  const [modal, setModal] = useState<"auth" | "fund" | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [size, setSize] = useState(4);
  const start = (count: number) => {
    setSize(count);
    setModal("fund");
  };
  useEffect(() => {
    try {
      setUser(JSON.parse(localStorage.getItem("ambagup_user") || "null"));
      const params = new URLSearchParams(location.search);
      if (params.get("login") === "1" || params.has("recovery_token")) setModal("auth");
    } catch { /* No stored session. */ }
  }, []);

  return (
    <main className="landing">
      <section id="home" className="hero" onPointerMove={e => {
        if (e.pointerType !== "mouse") return;
        const rect = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty("--mx", String(e.clientX / rect.width - 0.5));
        e.currentTarget.style.setProperty("--my", String((e.clientY - rect.top) / rect.height - 0.5));
      }}>
        <header>
          <Brand />
          <nav>
            <a href="#split">How it works</a>
            {user && <a href="/dashboard">Dashboard</a>}
            {user ? <button onClick={() => {
              fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
              setUser(null);
              localStorage.removeItem("ambagup_user");
              localStorage.removeItem("ambagup_token");
            }}>Sign out</button> : <button onClick={() => setModal("auth")}>Sign in <ArrowUpRight /></button>}
          </nav>
        </header>
        <div className="composition">
          <div className="hero-copy">
            <h1><span>Who paid</span> <span>what?</span></h1>
            <p>Split expenses and track who’s settled up.</p>
            <button className="fund-button" onClick={() => start(4)}>Start a fund <ArrowUpRight /></button>
          </div>
          <Artwork />
        </div>
        <a className="down" href="#split">See the split <ArrowDown /></a>
      </section>
      <Breakdown start={start} />
      <GroupInvite />
      <footer><Brand /><a href="#home">Back to top ↑</a></footer>
      {modal === "fund" && <FundPreview size={size} close={() => setModal(null)} />}
      {modal === "auth" && <AuthModal isOpen onClose={() => setModal(null)} onAuthenticated={(account, token) => {
        setUser(account);
        setModal(null);
        try {
          localStorage.setItem("ambagup_user", JSON.stringify(account));
          localStorage.setItem("ambagup_token", token);
          window.location.assign("/dashboard");
        } catch { /* Keep the session in memory. */ }
      }} />}
    </main>
  );
}

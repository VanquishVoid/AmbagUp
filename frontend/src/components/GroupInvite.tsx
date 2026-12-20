"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, Check, Copy, Minus, Plus } from "lucide-react";
import "./group-invite.css";
import Wordmark from "./Wordmark";

type Group = { id?: string; name: string; count: number; goal: number; inviteCode?: string | null };
const storageKey = "ambagup_local_groups";

function readGroup(value: unknown): Group | null {
  if (!value || typeof value !== "object") return null;
  const { id, name, count, goal, inviteCode } = value as Group;
  if (typeof name !== "string" || !name.trim() || name.length > 60 ||
      !Number.isInteger(Number(count)) || count < 2 || count > 1000 ||
      !Number.isFinite(Number(goal)) || goal < 1 || goal > 999999999) return null;
  return {
    id: typeof id === "string" ? id : undefined,
    name: name.trim(),
    count: Number(count),
    goal: Number(goal),
    inviteCode: typeof inviteCode === "string" ? inviteCode : null,
  };
}

function savedGroups(): Group[] {
  const data: unknown = JSON.parse(localStorage.getItem(storageKey) || "[]");
  if (!Array.isArray(data)) throw new Error("Invalid saved groups");
  return data.map(readGroup).filter((group): group is Group => group !== null);
}

const php = (amount: number) => "₱" + amount.toLocaleString("en-PH", { maximumFractionDigits: 2 });

export default function GroupInvite() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [selected, setSelected] = useState(-1);
  const [name, setName] = useState("");
  const [count, setCount] = useState("4");
  const [goal, setGoal] = useState("");
  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<Group | null>(null);
  const [issued, setIssued] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [syncedToCloud, setSyncedToCloud] = useState(false);
  const inviteText = useRef<HTMLTextAreaElement>(null);
  const reduced = useReducedMotion();
  const group = groups[selected];
  const numericCount = Number(count);
  const estimate = Number(goal) >= 1 && numericCount >= 2 && numericCount <= 1000
    ? php(Number(goal) / numericCount) : "—";
  const invitation = group
    ? `You’re invited to ${group.name}! We’re aiming for ${php(group.goal)} between ${group.count} people, about ${php(group.goal / group.count)} each.${group.inviteCode ? ` Join on AmbagUp with code ${group.inviteCode}!` : " Reply here if you’re in!"}`
    : "";

  function refreshDraft() {
    try {
      setDraft(readGroup(JSON.parse(localStorage.getItem("ambagup_draft") || "null")));
    } catch { setDraft(null); }
  }

  useEffect(() => {
    try { setGroups(savedGroups()); } catch { /* Saving will report unavailable storage. */ }
    refreshDraft();
    window.addEventListener("ambagup:draft", refreshDraft);
    return () => window.removeEventListener("ambagup:draft", refreshDraft);
  }, []);

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const entry = readGroup({ name, count, goal });
    if (!entry) {
      setMessage("Enter a group name, a goal and at least two people.");
      return;
    }

    setSubmitting(true);
    let createdEntry: Group = entry;
    let savedRemotely = false;
    try {
      const token = localStorage.getItem("ambagup_token");
      if (token) {
        const res = await fetch("/api/rooms", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + token,
          },
          body: JSON.stringify({
            name: entry.name,
            targetAmount: entry.goal,
            biome: "beach",
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success && data.room) {
          createdEntry = {
            ...entry,
            id: data.room.id,
            inviteCode: data.room.inviteCode ?? null,
          };
          savedRemotely = true;
        } else if (res.status !== 401) {
          setMessage(data?.error?.message || "Could not save group to your account. Please try again.");
          setSubmitting(false);
          return;
        }
      }

      const next = [createdEntry, ...savedGroups()];
      localStorage.setItem(storageKey, JSON.stringify(next));
      setGroups(next);
      setSelected(0);
      setIssued(true);
      setSyncedToCloud(savedRemotely);
      setMessage(
        savedRemotely
          ? "Group created and saved to your dashboard!"
          : "Saved on this device. Sign in to sync groups to your dashboard."
      );
      setName("");
      setGoal("");
      setCount("4");
    } catch {
      setMessage("Couldn’t save the group. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function copyInvitation() {
    try {
      await navigator.clipboard.writeText(invitation);
      setMessage("Invitation copied. Paste it into your group chat.");
    } catch {
      inviteText.current?.select();
      setMessage("Copy the selected invitation text to share it.");
    }
  }

  return (
    <section id="create" className="closing" aria-labelledby="invite-heading">
      <div className="closing-copy">
        <h2 id="invite-heading">Your <br />turn<span>.</span></h2>
        <p>Get your friends in on the plan. Make a group and copy the invite into your chat.</p>
        {groups.length > 0 && (
          <select className="saved-groups" aria-label="Open a saved group" value={selected}
            onChange={e => {
              setSelected(Number(e.target.value));
              setIssued(false);
              setMessage("");
            }}>
            <option value="-1">New group</option>
            {groups.map((item, i) => (
              <option key={i} value={i}>{item.name} · {php(item.goal)} / {item.count} people</option>
            ))}
          </select>
        )}
      </div>
      <div className="pass-stage">
        <motion.div className="pass-motion"
          initial={reduced ? false : { opacity: 0, y: 100, rotate: 14, rotateX: 40 }}
          whileInView={{ opacity: 1, y: 0, rotate: 0, rotateX: 0 }}
          viewport={{ once: true, amount: .12 }}
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 100, damping: 15 }}>
          <div className="group-pass" onPointerMove={e => {
            if (reduced || e.pointerType !== "mouse") return;
            const rect = e.currentTarget.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width;
            e.currentTarget.style.setProperty("--glint", x * 100 + "%");
            e.currentTarget.style.setProperty("--tilt", (x - .5) * 7 + "deg");
          }} onPointerLeave={e => {
            e.currentTarget.style.removeProperty("--tilt");
            e.currentTarget.style.removeProperty("--glint");
          }}>
            <div className="pass-top">
              <Wordmark />
              <span className="pass-code">GROUP PASS &nbsp; / &nbsp; {group ? "ISSUED" : "DRAFT"}</span>
            </div>
            <div className="pass-body">
              {group ? (
                <div className="pass-result">
                  <h3>{group.name}</h3>
                  <label>Invitation text
                    <textarea readOnly ref={inviteText} value={invitation} onFocus={e => e.target.select()} />
                  </label>
                  <button className="fund-button" onClick={copyInvitation}>
                    {message.startsWith("Invitation copied") ? <Check /> : <Copy />} Copy invite
                  </button>
                  {(syncedToCloud || group.id) && (
                    <a className="pass-link" href="/dashboard">Open in Dashboard →</a>
                  )}
                  <button className="pass-link" onClick={() => {
                    setSelected(-1);
                    setMessage("");
                    setIssued(false);
                  }}>Create another group</button>
                </div>
              ) : (
                <form onSubmit={create} onChange={() => setMessage("")}>
                  <label>Group name
                    <input required maxLength={60} pattern=".*\S.*" placeholder="Cebu weekend"
                      value={name} onChange={e => setName(e.target.value)} />
                  </label>
                  <div className="pass-fields">
                    <label>Goal (₱)
                      <input type="number" min="1" max="999999999" step="0.01" required placeholder="16,160"
                        value={goal} onChange={e => setGoal(e.target.value)} />
                    </label>
                    <div>
                      <label htmlFor="pass-count">People</label>
                      <div className="pass-count">
                        <button type="button" aria-label="Remove a group member" disabled={numericCount <= 2}
                          onClick={() => setCount(String(numericCount - 1))}><Minus /></button>
                        <input id="pass-count" type="number" min="2" max="1000" required value={count}
                          onChange={e => setCount(e.target.value)} />
                        <button type="button" aria-label="Add a group member" disabled={numericCount >= 1000}
                          onClick={() => setCount(String(Math.max(2, numericCount + 1)))}><Plus /></button>
                      </div>
                    </div>
                  </div>
                  <div className="pass-estimate">Estimated share <output>{estimate}</output></div>
                  <button className="fund-button" type="submit" disabled={submitting}>
                    {submitting ? "Creating…" : <>Create group <ArrowUpRight /></>}
                  </button>
                  {draft && <button type="button" className="pass-link" onClick={() => {
                    setName(draft.name);
                    setCount(String(draft.count));
                    setGoal(String(draft.goal));
                    setMessage("");
                  }}>Use saved fund details</button>}
                </form>
              )}
              <p role="status">{message || "Sign in to sync created groups straight to your dashboard."}</p>
            </div>
            <div className="pass-stub" key={issued ? "torn" : "attached"} data-issued={issued}>
              <div className="barcode" aria-hidden="true" />
              <strong>{group ? "YOU’RE IN!" : "ADMIT " + (count || "—")}</strong>
            </div>
          </div>
        </motion.div>
        <div className="pass-star" aria-hidden="true" />
        <div className="pass-coin" aria-hidden="true" />
      </div>
    </section>
  );
}

"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowUpRight, Minus, Plus } from "lucide-react";
import "./group-invite.css";
import Wordmark from "../brand/Wordmark";

type Group = { name: string; count: number; goal: number };


function readGroup(value: unknown): Group | null {
  if (!value || typeof value !== "object") return null;
  const { name, count, goal } = value as Group;
  if (typeof name !== "string" || !name.trim() || name.length > 60 ||
      !Number.isInteger(Number(count)) || count < 2 || count > 1000 ||
      !Number.isFinite(Number(goal)) || goal < 1 || goal > 999999999) return null;
  return { name: name.trim(), count: Number(count), goal: Number(goal) };
}


const php = (amount: number) => "₱" + amount.toLocaleString("en-PH", { maximumFractionDigits: 2 });

export default function GroupInvite() {
  const [group, setGroup] = useState<Group | null>(null);
  const [name, setName] = useState("Cebu weekend");
  const [count, setCount] = useState("4");
  const [goal, setGoal] = useState("16160");
  const [message, setMessage] = useState("");
  const reduced = useReducedMotion();
  const numericCount = Number(count);
  const estimate = Number(goal) >= 1 && numericCount >= 2 && numericCount <= 1000
    ? php(Number(goal) / numericCount) : "—";
  const invitation = group
    ? `You’re invited to ${group.name}! We’re aiming for ${php(group.goal)} between ${group.count} people, about ${php(group.goal / group.count)} each. Reply here if you’re in!`
    : "";


  function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entry = readGroup({ name, count, goal });
    if (!entry) {
      setMessage("Enter a group name, a goal and at least two people.");
      return;
    }
    setGroup(entry);
    setMessage("");
  }
  return (
    <section id="create" className="closing" aria-labelledby="invite-heading">
      <div className="closing-copy">
        <h2 id="invite-heading">Your <br />turn<span>.</span></h2>
        <p>Preview an invitation. To create a real group, open your dashboard.</p>
        <a className="fund-button" href="/dashboard">Open dashboard <ArrowUpRight /></a>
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
              <span className="pass-code">SAMPLE PASS</span>
            </div>
            <div className="pass-body">
              {group ? (
                <div className="pass-result">
                  <h3>{group.name}</h3>
                  <label>Sample invitation<textarea readOnly value={invitation} /></label>
                  <button className="fund-button" onClick={() => setGroup(null)}>Edit sample</button>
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
                  <button className="fund-button" type="submit">Preview invite <ArrowUpRight /></button>

                </form>
              )}
              <p role="status">{message || "Sample only. Nothing is saved or sent."}</p>
            </div>
            <div className="pass-stub" key={group ? "torn" : "attached"} data-issued={!!group}>
              <div className="barcode" aria-hidden="true" />
              <strong>{group ? "SAMPLE" : "ADMIT " + (count || "—")}</strong>
            </div>
          </div>
        </motion.div>
        <div className="pass-star" aria-hidden="true" />
        <div className="pass-coin" aria-hidden="true" />
      </div>
    </section>
  );
}

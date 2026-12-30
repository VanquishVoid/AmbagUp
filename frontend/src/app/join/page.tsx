"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import Wordmark from "@/components/brand/Wordmark";

function JoinGroupContent() {
  const params = useSearchParams();
  const initialCode = (params.get("code") || "").trim().toUpperCase();
  const [code, setCode] = useState(initialCode);
  const [hasSession, setHasSession] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setHasSession(Boolean(localStorage.getItem("ambagup_token")));
    if (initialCode) setCode(initialCode);
  }, [initialCode]);

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(cleaned)) {
      setError("Enter a valid invite code (4–12 letters & numbers).");
      return;
    }

    const token = localStorage.getItem("ambagup_token");
    if (!token) {
      localStorage.setItem("ambagup_pending_invite", cleaned);
      window.location.assign(`/?login=1&invite=${encodeURIComponent(cleaned)}`);
      return;
    }

    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/rooms/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + token,
        },
        body: JSON.stringify({ inviteCode: cleaned }),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) {
        localStorage.removeItem("ambagup_token");
        localStorage.setItem("ambagup_pending_invite", cleaned);
        window.location.assign(`/?login=1&invite=${encodeURIComponent(cleaned)}`);
        return;
      }
      if (!res.ok || !data?.room?.id) {
        setError(data?.error?.message || "Could not join that group. Check the invite code.");
        return;
      }
      window.location.assign(`/dashboard?room=${encodeURIComponent(data.room.id)}`);
    } catch {
      setError("Network error while joining group. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#f8f8f2] text-[#12130f] dark:bg-[#0e100d] dark:text-[#f5f5ee] flex flex-col">
      <header className="border-b border-black/10 dark:border-white/10 px-6 py-4 flex items-center justify-between">
        <Link href="/" aria-label="AmbagUp home">
          <Wordmark />
        </Link>
        <Link
          href="/dashboard"
          className="text-sm font-semibold px-4 py-2 rounded-full border border-black/15 dark:border-white/15 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
        >
          Dashboard
        </Link>
      </header>

      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-black/10 dark:border-white/10 bg-white dark:bg-[#171915] p-7 shadow-sm space-y-5">
          <div className="space-y-1.5">
            <span className="inline-block text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-[#ceff00] text-[#10110e]">
              Group Invite
            </span>
            <h1 className="text-2xl font-black tracking-tight">Join an AmbagUp group</h1>
            <p className="text-sm opacity-75">
              {hasSession
                ? "Confirm the invite code below to enter the group ledger, chat, and Money Pot."
                : "Sign in or register to join this group automatically with your invite code."}
            </p>
          </div>

          <form onSubmit={handleJoin} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wider opacity-70">
                Invite code
              </span>
              <input
                type="text"
                required
                maxLength={12}
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. AB12CD"
                className="w-full rounded-xl border border-black/15 dark:border-white/15 bg-transparent px-4 py-3 text-lg font-mono font-bold tracking-[0.2em] uppercase focus:outline-none focus:ring-2 focus:ring-[#ceff00]"
              />
            </label>

            {error && (
              <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-[#10110e] dark:bg-[#ceff00] text-white dark:text-[#10110e] font-bold py-3.5 text-sm hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer"
            >
              {busy
                ? "Joining group..."
                : hasSession
                ? "Join group & open room"
                : "Sign in to join group"}
            </button>
          </form>
        </div>
      </div>
    </main>
  );
}

export default function JoinPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#f8f8f2] dark:bg-[#0e100d]" />}>
      <JoinGroupContent />
    </Suspense>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import confetti from "canvas-confetti";
import AuthModal, { AuthUser } from "./AuthModal";
import PixelIcon from "./PixelIcon";
import PixelWorldCanvas from "./PixelWorldCanvas";
import { BiomeId, ChatMessage, TRIP_BIOMES } from "@/data/trips";

export default function LandingPage() {
  const [activeBiome, setActiveBiome] = useState<BiomeId>("camp");
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [coinBurstTrigger, setCoinBurstTrigger] = useState<number>(0);

  // Per-biome interactive Money Pot balances (all 8 worlds)
  const [potAmounts, setPotAmounts] = useState<Record<BiomeId, number>>(() => {
    const initial = {} as Record<BiomeId, number>;
    for (const b of TRIP_BIOMES) {
      initial[b.id] = b.initialAmount;
    }
    return initial;
  });

  // Per-biome interactive Group Chat messages (all 8 worlds)
  const [chatByBiome, setChatByBiome] = useState<
    Record<BiomeId, ChatMessage[]>
  >(() => {
    const initial = {} as Record<BiomeId, ChatMessage[]>;
    for (const b of TRIP_BIOMES) {
      initial[b.id] = b.messages;
    }
    return initial;
  });

  const [draftMessage, setDraftMessage] = useState("");
  const [modalMode, setModalMode] = useState<"create" | "join" | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [newTripName, setNewTripName] = useState("");
  const [newTripTarget, setNewTripTarget] = useState("5000");
  const [joinCode, setJoinCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ambagup_user");
      if (saved) setCurrentUser(JSON.parse(saved) as AuthUser);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleAuthenticated = (user: AuthUser, token: string) => {
    setCurrentUser(user);
    try {
      localStorage.setItem("ambagup_user", JSON.stringify(user));
      localStorage.setItem("ambagup_token", token);
    } catch {
      // ignore storage errors
    }
    setNotice(`Welcome aboard, ${user.name}! Passport verified.`);
  };

  const handleSignOut = () => {
    setCurrentUser(null);
    try {
      localStorage.removeItem("ambagup_user");
      localStorage.removeItem("ambagup_token");
    } catch {
      // ignore storage errors
    }
    setNotice("Signed out cleanly.");
  };

  const currentTrip =
    TRIP_BIOMES.find((b) => b.id === activeBiome) || TRIP_BIOMES[0];
  const currentAmount = potAmounts[activeBiome];
  const progressPct = Math.min(
    100,
    Math.round((currentAmount / currentTrip.targetAmount) * 100)
  );

  const handleSelectBiome = (id: BiomeId) => {
    setAutoRotate(false);
    setActiveBiome(id);
  };

  const handleDropCoin = () => {
    setCoinBurstTrigger((n) => n + 1);
    const nextAmount =
      currentAmount >= currentTrip.targetAmount
        ? currentTrip.initialAmount
        : Math.min(currentTrip.targetAmount, currentAmount + 200);

    setPotAmounts((prev) => ({
      ...prev,
      [activeBiome]: nextAmount,
    }));

    if (nextAmount >= currentTrip.targetAmount) {
      confetti({
        particleCount: 70,
        spread: 65,
        origin: { y: 0.7 },
        colors: ["#fbbf24", "#4ade80", "#38bdf8", "#fb7185"],
      });
    }
  };

  const handleSendMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftMessage.trim();
    if (!trimmed) return;

    const newMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: currentUser ? currentUser.name : "You",
      avatarColor: currentUser ? currentUser.avatarColor : "#4ade80",
      text: trimmed,
    };

    setChatByBiome((prev) => ({
      ...prev,
      [activeBiome]: [...prev[activeBiome], newMsg],
    }));
    setDraftMessage("");
  };

  const handleSingilNudge = () => {
    const remaining = Math.max(0, currentTrip.targetAmount - currentAmount);
    const nudge: ChatMessage = {
      id: `bot-${Date.now()}`,
      sender: "Singil Bot",
      avatarColor: "#f472b6",
      text:
        remaining === 0
          ? `${currentTrip.tripName} is 100% funded! Ready to roll!`
          : `Friendly reminder: ₱${remaining.toLocaleString()} left to reach 100% for ${currentTrip.tripName}!`,
      isBot: true,
    };
    setChatByBiome((prev) => ({
      ...prev,
      [activeBiome]: [...prev[activeBiome], nudge],
    }));
  };

  const handleCreateTrip = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newTripName.trim() || "Barkada Weekend Escape";
    setNotice(
      `Created "${name}" (${currentTrip.label} • ₱${Number(
        newTripTarget || 5000
      ).toLocaleString()} goal). Ready for live room sync!`
    );
    setModalMode(null);
    setNewTripName("");
  };

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCode.trim().toUpperCase() || "LAUNION-26";
    setNotice(`Joining room code "${code}"... (Live room view coming next!)`);
    setModalMode(null);
    setJoinCode("");
  };

  return (
    <div className="relative min-h-screen overflow-x-hidden text-slate-100">
      {/* 60fps Rotating Pixel Planet with 8 Trip Biomes + Pixel Bus + Pixel Airplane */}
      <PixelWorldCanvas
        activeBiome={activeBiome}
        autoRotate={autoRotate}
        coinBurstTrigger={coinBurstTrigger}
      />

      {/* TOP BAR: Minimized White Pixel Logo (Top-Left) + Utility Controls (Top-Right) */}
      <header className="relative z-20 border-b-2 border-slate-800/90 bg-[#05070e]/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          {/* Minimized signature white chromatic pixel logo */}
          <a
            href="#top"
            className="ambag-logo font-pixel-arcade text-sm tracking-wider sm:text-base"
          >
            AMBAGUP
          </a>

          <div className="flex items-center gap-2">
            <a
              href="#demo"
              className="hidden border-2 border-slate-700 bg-slate-950/90 px-3 py-1.5 font-pixel text-[11px] text-slate-300 hover:border-sky-400 hover:text-white md:inline-block"
            >
              LIVE DEMO
            </a>
            <a
              href="#how-it-works"
              className="hidden border-2 border-slate-700 bg-slate-950/90 px-3 py-1.5 font-pixel text-[11px] text-slate-300 hover:border-sky-400 hover:text-white md:inline-block"
            >
              FEATURES
            </a>
            <button
              onClick={() => setAutoRotate((r) => !r)}
              className="flex items-center gap-1.5 border-2 border-slate-700 bg-slate-950/90 px-2.5 py-1.5 font-pixel text-[11px] text-slate-300 hover:border-amber-400 hover:text-amber-200"
              title="Toggle continuous world rotation"
            >
              {autoRotate ? (
                <>
                  <PixelIcon name="pause" className="h-3.5 w-3.5 text-amber-400" />
                  <span className="hidden sm:inline">ORBIT ON</span>
                </>
              ) : (
                <>
                  <PixelIcon name="play" className="h-3.5 w-3.5 text-sky-400" />
                  <span className="hidden sm:inline">ORBIT</span>
                </>
              )}
            </button>
            {currentUser ? (
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 border-2 border-slate-700 bg-slate-950/90 px-2.5 py-1">
                  <span
                    className="flex h-5 w-5 items-center justify-center border border-white font-pixel text-[10px] font-bold text-slate-950"
                    style={{ backgroundColor: currentUser.avatarColor }}
                  >
                    {currentUser.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="hidden max-w-[100px] truncate font-pixel text-[11px] font-bold text-white sm:inline">
                    {currentUser.name}
                  </span>
                </div>
                <button
                  onClick={handleSignOut}
                  className="pixel-btn-dark px-2.5 py-1.5 font-pixel text-[10px] font-bold text-rose-300 hover:border-rose-400"
                >
                  OUT
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowAuthModal(true)}
                className="pixel-btn-dark px-3 py-1.5 font-pixel text-[11px] font-bold tracking-wider"
              >
                SIGN IN
              </button>
            )}
          </div>
        </div>
      </header>

      {/* HERO: SKY-TOP HEADER + CENTERED 8-PLACE SELECTOR + OPEN PLANET STAGE + COMPACT BOTTOM STRIP */}
      <main id="top" className="relative z-10">
        <section className="mx-auto flex min-h-[calc(100vh-56px)] max-w-6xl flex-col justify-between px-4 pb-5 pt-6 sm:pt-8">
          {/* UPPER SKY ZONE: Clear Headline, Primary Buttons & 8 Trip Places Selector */}
          <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
            <h1 className="font-pixel text-2xl font-bold tracking-wide text-white drop-shadow-[0_3px_0_#02040a] sm:text-4xl">
              PLAN TRIPS. CHAT. FILL THE POT.
            </h1>

            <p className="mt-2 max-w-xl font-pixel-body text-sm text-slate-300 sm:text-base">
              Messenger-style group chat &amp; live animated Money Pot for
              barkada outings, foodtrips, and class funds.
            </p>

            {/* Primary Actions */}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button
                onClick={() => setModalMode("create")}
                className="pixel-btn-amber flex items-center gap-2 px-5 py-2.5 font-pixel text-xs font-bold tracking-wider sm:text-sm"
              >
                <PixelIcon name="plus" className="h-4 w-4" />
                CREATE TRIP ROOM
              </button>

              <button
                onClick={() => setModalMode("join")}
                className="pixel-btn-dark flex items-center gap-2 px-4 py-2.5 font-pixel text-xs font-bold tracking-wider sm:text-sm"
              >
                <PixelIcon name="lock-open" className="h-4 w-4 text-sky-400" />
                JOIN WITH CODE
              </button>
            </div>

            {/* 8 Trip Places Interaction UI — Centered right below Create Trip Room */}
            <div className="pixel-dock mt-4 w-full max-w-2xl p-1.5">
              <div className="grid grid-cols-4 gap-1.5">
                {TRIP_BIOMES.map((biome) => {
                  const isSelected = activeBiome === biome.id && !autoRotate;
                  return (
                    <button
                      key={biome.id}
                      onClick={() => handleSelectBiome(biome.id)}
                      className={`flex items-center justify-center gap-1.5 border-2 px-2 py-1.5 font-pixel text-[10px] font-bold tracking-wider transition-all sm:text-[11px] ${
                        isSelected
                          ? "border-amber-300 bg-amber-500/25 text-amber-200 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.45)]"
                          : "border-slate-700 bg-slate-950/85 text-slate-300 hover:border-slate-400 hover:text-white"
                      }`}
                      title={biome.tripName}
                    >
                      <PixelIcon
                        name={biome.icon}
                        className="h-3.5 w-3.5 shrink-0"
                      />
                      <span className="truncate">{biome.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {notice && (
              <div className="pixel-box mt-3 flex items-center gap-2 border-emerald-500 px-3 py-1.5 font-pixel-body text-xs text-emerald-300">
                <PixelIcon
                  name="check"
                  className="h-4 w-4 shrink-0 text-emerald-400"
                />
                <span>{notice}</span>
                <button
                  onClick={() => setNotice(null)}
                  className="ml-1 text-slate-400 hover:text-white"
                >
                  <PixelIcon name="close" className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* OPEN MIDDLE STAGE: Completely unobstructed view of the 8-Biome Pixel Planet, Bus & Plane */}
          <div className="pointer-events-none flex-1" />

          {/* COMPACT BOXY BOTTOM STRIP: Active Place + Live Money Pot + Quick Coin + Chat Jump */}
          <div className="mx-auto w-full max-w-2xl">
            <div className="pixel-dock flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center border-2 border-amber-400/70 bg-amber-500/15 text-amber-300">
                  <PixelIcon name={currentTrip.icon} className="h-4 w-4" />
                </div>

                <div className="text-left">
                  <div className="flex items-center gap-1.5 font-pixel text-[10px] text-amber-300 sm:text-[11px]">
                    <PixelIcon name="coin" className="h-3.5 w-3.5" />
                    <span>
                      {currentTrip.shortLabel}: ₱{currentAmount.toLocaleString()}{" "}
                      / ₱{currentTrip.targetAmount.toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-1 h-2.5 w-32 border border-slate-500 bg-slate-950 sm:w-44">
                    <div
                      className={`h-full transition-all duration-300 ${
                        progressPct >= 100 ? "hp-bar-fill" : "hp-bar-fill-gold"
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>

                <button
                  onClick={handleDropCoin}
                  className="pixel-btn-amber px-2.5 py-1.5 font-pixel text-[11px] font-bold"
                  title="Toss ₱200 into the Money Pot"
                >
                  +₱200
                </button>
              </div>

              <a
                href="#demo"
                className="pixel-btn-dark flex items-center gap-1.5 px-3 py-1.5 font-pixel text-[11px] font-bold text-sky-200"
              >
                <PixelIcon name="chat" className="h-3.5 w-3.5 text-sky-400" />
                OPEN CHAT
                <PixelIcon
                  name="arrow-down"
                  className="h-3.5 w-3.5 text-slate-400"
                />
              </a>
            </div>
          </div>
        </section>

        {/* INTERACTIVE DEMO SECTION: BOXY MONEY POT + MESSENGER-STYLE GROUP CHAT */}
        <section id="demo" className="mx-auto max-w-5xl px-4 py-16">
          <div className="mb-6 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <div className="flex items-center gap-1.5 font-pixel text-xs tracking-widest text-sky-400">
                <PixelIcon name="map" className="h-4 w-4" />
                LIVE ROOM PREVIEW
              </div>
              <h2 className="mt-1 font-pixel text-2xl font-bold text-white sm:text-3xl">
                Group Chat + Animated Money Pot
              </h2>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TRIP_BIOMES.map((b) => (
                <button
                  key={b.id}
                  onClick={() => handleSelectBiome(b.id)}
                  className={`flex items-center gap-1 border-2 px-2 py-1 font-pixel text-[10px] font-bold ${
                    activeBiome === b.id
                      ? "border-amber-400 bg-amber-500/20 text-amber-200"
                      : "border-slate-700 bg-slate-950/90 text-slate-400 hover:text-white"
                  }`}
                >
                  <PixelIcon name={b.icon} className="h-3 w-3" />
                  {b.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left: Boxy Money Pot HUD */}
            <div className="pixel-box flex flex-col justify-between p-5 lg:col-span-5">
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3">
                  <div className="flex items-center gap-2 font-pixel text-xs font-bold text-amber-300">
                    <PixelIcon name="coin" className="h-4 w-4" />
                    MONEY POT
                  </div>
                  <span className="border-2 border-emerald-500 bg-emerald-950/80 px-2 py-0.5 font-pixel text-[11px] font-bold text-emerald-300">
                    {progressPct}% FUNDED
                  </span>
                </div>

                <div>
                  <div className="flex items-center gap-2 font-pixel text-lg font-bold text-white">
                    <PixelIcon
                      name={currentTrip.icon}
                      className="h-5 w-5 text-amber-300"
                    />
                    {currentTrip.tripName}
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-pixel-body text-sm text-slate-400">
                    <PixelIcon name="users" className="h-4 w-4 text-sky-400" />
                    {currentTrip.membersCount} members in this room
                  </div>
                </div>

                <div className="border-2 border-slate-700 bg-slate-950 p-4">
                  <div className="flex items-baseline justify-between">
                    <span className="font-pixel text-2xl font-bold text-amber-300">
                      ₱{currentAmount.toLocaleString()}
                    </span>
                    <span className="font-pixel text-xs text-slate-400">
                      / ₱{currentTrip.targetAmount.toLocaleString()}
                    </span>
                  </div>

                  {/* Segmented Pixel HP Progress Bar */}
                  <div className="mt-3 h-6 w-full overflow-hidden border-2 border-slate-500 bg-slate-900">
                    <div
                      className={`h-full transition-all duration-300 ${
                        progressPct >= 100 ? "hp-bar-fill" : "hp-bar-fill-gold"
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  <p className="mt-2 font-pixel-body text-xs text-slate-400">
                    {progressPct >= 100
                      ? "100% Funded! Tap again to reset demo."
                      : `₱${(
                          currentTrip.targetAmount - currentAmount
                        ).toLocaleString()} left — toss coins to watch it fill!`}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex flex-col gap-2.5">
                <button
                  onClick={handleDropCoin}
                  className="pixel-btn-amber flex w-full items-center justify-center gap-2 py-3 font-pixel text-xs font-bold tracking-wider"
                >
                  <PixelIcon name="coin" className="h-4 w-4" />
                  DROP ₱200 COIN INTO POT
                </button>
                <button
                  onClick={handleSingilNudge}
                  className="pixel-btn-dark flex w-full items-center justify-center gap-2 border-pink-500/70 py-2 font-pixel text-[11px] font-bold text-pink-200 hover:border-pink-400"
                >
                  <PixelIcon name="message-text" className="h-4 w-4" />
                  SEND SINGIL NUDGE TO CHAT
                </button>
              </div>
            </div>

            {/* Right: Boxy Messenger-Style Group Chat */}
            <div className="pixel-box flex flex-col p-5 lg:col-span-7">
              <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3">
                <div className="flex items-center gap-2 font-pixel text-xs font-bold text-sky-300">
                  <PixelIcon name="chat" className="h-4 w-4" />
                  BARKADA CHAT — {currentTrip.shortLabel}
                </div>
                <span className="font-pixel text-[10px] font-bold text-emerald-400">
                  ■ ONLINE
                </span>
              </div>

              <div className="my-4 flex max-h-72 flex-1 flex-col gap-3 overflow-y-auto pr-1">
                {chatByBiome[activeBiome].map((msg) => {
                  const isMe =
                    msg.sender === "You" ||
                    (currentUser !== null && msg.sender === currentUser.name);
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-start gap-2.5 ${
                        isMe ? "flex-row-reverse" : ""
                      }`}
                    >
                      <div
                        className="flex h-8 w-8 shrink-0 items-center justify-center border-2 border-slate-950 font-pixel text-xs font-bold text-slate-950 shadow-[2px_2px_0_#000]"
                        style={{ backgroundColor: msg.avatarColor }}
                      >
                        {msg.sender.slice(0, 1).toUpperCase()}
                      </div>
                      <div
                        className={`max-w-[82%] border-2 px-3 py-2 font-pixel-body text-sm ${
                          msg.isBot
                            ? "border-amber-500/70 bg-amber-950/50 text-amber-100"
                            : isMe
                            ? "border-emerald-500/70 bg-emerald-950/60 text-emerald-100"
                            : "border-slate-700 bg-slate-900 text-slate-200"
                        }`}
                      >
                        <div className="mb-0.5 flex items-center gap-2 font-pixel text-[10px] text-slate-400">
                          <span>{msg.sender}</span>
                          {msg.badge && (
                            <span className="border border-emerald-500/60 bg-emerald-500/20 px-1.5 py-0.5 text-[9px] text-emerald-300">
                              {msg.badge}
                            </span>
                          )}
                        </div>
                        <div>{msg.text}</div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={handleSendMessage}
                className="flex items-center gap-2 border-t-2 border-slate-800 pt-3"
              >
                <input
                  type="text"
                  value={draftMessage}
                  onChange={(e) => setDraftMessage(e.target.value)}
                  placeholder="Type a message (e.g. 'Sent ₱500 via GCash!')"
                  className="flex-1 border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white placeholder-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="pixel-btn-dark flex items-center gap-1.5 border-sky-400 px-4 py-2 font-pixel text-xs font-bold text-sky-200"
                >
                  SEND
                  <PixelIcon name="arrow-right" className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          </div>
        </section>

        {/* FEATURES SECTION */}
        <section
          id="how-it-works"
          className="mx-auto max-w-5xl px-4 pb-20 pt-4"
        >
          <div className="mb-8 text-center">
            <div className="font-pixel text-xs tracking-widest text-amber-400">
              WHY AMBAGUP
            </div>
            <h2 className="mt-1 font-pixel text-2xl font-bold text-white sm:text-3xl">
              Everything Your Barkada Needs in One Place
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="pixel-box p-5">
              <div className="mb-3 inline-flex border-2 border-sky-400 bg-sky-950 p-2 text-sky-300">
                <PixelIcon name="chat" className="h-5 w-5" />
              </div>
              <h3 className="font-pixel text-sm font-bold text-white">
                1. Messenger-Style Chat
              </h3>
              <p className="mt-2 font-pixel-body text-sm text-slate-300">
                Talk, vote on quick polls, drop GCash/Maya resibos, and let
                Singil Bot send gentle reminders inside the same chat.
              </p>
            </div>

            <div className="pixel-box p-5">
              <div className="mb-3 inline-flex border-2 border-amber-400 bg-amber-950 p-2 text-amber-300">
                <PixelIcon name="coin" className="h-5 w-5" />
              </div>
              <h3 className="font-pixel text-sm font-bold text-white">
                2. Live Animated Money Pot
              </h3>
              <p className="mt-2 font-pixel-body text-sm text-slate-300">
                Watch the pixel HP pot fill up live as friends pay, with
                automatic debt simplification and class liquidation export.
              </p>
            </div>

            <div className="pixel-box border-amber-400/70 p-5">
              <div className="mb-3 inline-flex border-2 border-purple-400 bg-purple-950 p-2 text-purple-300">
                <PixelIcon name="card-text" className="h-5 w-5" />
              </div>
              <div className="flex items-center gap-2">
                <h3 className="font-pixel text-sm font-bold text-white">
                  3. Gemini AI Receipt Scan
                </h3>
                <span className="border border-amber-400 bg-amber-500/20 px-1.5 py-0.5 font-pixel text-[9px] text-amber-300">
                  NEXT
                </span>
              </div>
              <p className="mt-2 font-pixel-body text-sm text-slate-300">
                Upload a receipt photo or type Taglish in chat—Gemini reads the
                items and suggests who owes what automatically.
              </p>
            </div>
          </div>

          <footer className="mt-14 border-t-2 border-slate-800 pt-6 text-center font-pixel text-[11px] tracking-wider text-slate-500">
            AMBAGUP © {new Date().getFullYear()} • PIXEL BARKADA TRIPS &amp;
            AMBAGAN
          </footer>
        </section>
      </main>

      {/* BOXY RETRO MODAL: CREATE TRIP OR JOIN BY CODE */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="pixel-box w-full max-w-md border-amber-400 p-6">
            <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3">
              <div className="flex items-center gap-2 font-pixel text-xs font-bold text-amber-300">
                {modalMode === "create" ? (
                  <>
                    <PixelIcon name="bus" className="h-4 w-4" />
                    CREATE TRIP ROOM
                  </>
                ) : (
                  <>
                    <PixelIcon name="lock-open" className="h-4 w-4 text-sky-400" />
                    JOIN WITH INVITE CODE
                  </>
                )}
              </div>
              <button
                onClick={() => setModalMode(null)}
                className="border border-slate-700 p-1 text-slate-400 hover:border-white hover:text-white"
              >
                <PixelIcon name="close" className="h-4 w-4" />
              </button>
            </div>

            {modalMode === "create" ? (
              <form onSubmit={handleCreateTrip} className="mt-4 space-y-4">
                <div>
                  <label className="block font-pixel text-[11px] text-slate-300">
                    TRIP / ROOM NAME
                  </label>
                  <input
                    type="text"
                    value={newTripName}
                    onChange={(e) => setNewTripName(e.target.value)}
                    placeholder="e.g. Siargao Barkada Trip"
                    className="mt-1.5 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-pixel text-[11px] text-slate-300">
                    TARGET MONEY POT (PHP)
                  </label>
                  <input
                    type="number"
                    min={100}
                    value={newTripTarget}
                    onChange={(e) => setNewTripTarget(e.target.value)}
                    className="mt-1.5 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block font-pixel text-[11px] text-slate-300">
                    TRIP WORLD BIOME
                  </label>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    {TRIP_BIOMES.map((b) => (
                      <button
                        type="button"
                        key={b.id}
                        onClick={() => handleSelectBiome(b.id)}
                        className={`flex items-center gap-1.5 border-2 px-2.5 py-1.5 font-pixel text-[10px] font-bold ${
                          activeBiome === b.id
                            ? "border-amber-400 bg-amber-500/20 text-amber-200"
                            : "border-slate-700 bg-slate-900 text-slate-300"
                        }`}
                      >
                        <PixelIcon name={b.icon} className="h-3.5 w-3.5" />
                        <span className="truncate">{b.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  className="pixel-btn-amber w-full py-3 font-pixel text-xs font-bold tracking-wider"
                >
                  LAUNCH TRIP ROOM
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinRoom} className="mt-4 space-y-4">
                <div>
                  <label className="block font-pixel text-[11px] text-slate-300">
                    ENTER BARKADA INVITE CODE
                  </label>
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="e.g. LAUNION-26"
                    className="mt-1.5 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel text-sm uppercase tracking-widest text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="pixel-btn-amber w-full py-3 font-pixel text-xs font-bold tracking-wider"
                >
                  JOIN ROOM
                </button>
              </form>
            )}
          </div>
        </div>
      )}
      {/* CONCEPT 2: BARKADA BOARDING PASS AUTH POP-UP */}
      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}

"use client";

import React, { useState } from "react";
import PixelIcon from "./PixelIcon";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
  provider: string;
}

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (user: AuthUser, token: string) => void;
}

type AuthView = "login" | "register" | "forgot" | "reset";

const AVATAR_COLORS = [
  "#38bdf8",
  "#fbbf24",
  "#4ade80",
  "#f472b6",
  "#a78bfa",
  "#fb923c",
];

const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export default function AuthModal({
  isOpen,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [view, setView] = useState<AuthView>("login");
  const [avatarColor, setAvatarColor] = useState<string>(AVATAR_COLORS[0]);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!isOpen) return null;

  const previewInitial = (
    name.trim() ||
    email.trim() ||
    "T"
  )[0].toUpperCase();

  const previewName =
    name.trim() || (email.includes("@") ? email.split("@")[0] : "New Traveler");

  const resetMessages = () => {
    setError(null);
    setInfo(null);
  };

  const handleSocialLogin = async (
    provider: "google" | "discord" | "facebook"
  ) => {
    resetMessages();
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/oauth`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          email: email.includes("@") ? email : undefined,
          name: name.trim() || undefined,
          avatarColor,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Social sign-in failed.");
      }
      onAuthenticated(data.user, data.token);
      onClose();
    } catch (err) {
      // Graceful local fallback if backend dev server isn't running yet
      if (err instanceof TypeError) {
        const fallbackUser: AuthUser = {
          id: `local_${Date.now()}`,
          email: email.includes("@")
            ? email
            : `traveler.${provider}@ambagup.dev`,
          name:
            name.trim() ||
            `${provider[0].toUpperCase()}${provider.slice(1)} Traveler`,
          avatarColor,
          provider,
        };
        onAuthenticated(fallbackUser, "local-dev-session");
        onClose();
      } else {
        setError(err instanceof Error ? err.message : "Sign-in failed.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);

    const endpoint =
      view === "register" ? "/api/auth/register" : "/api/auth/login";

    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          name: view === "register" ? name : undefined,
          avatarColor,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Authentication failed.");
      }
      onAuthenticated(data.user, data.token);
      onClose();
    } catch (err) {
      if (err instanceof TypeError) {
        setError(
          "Backend API is offline. Start `cd backend; npm run dev` or use a Social Login button for offline preview."
        );
      } else {
        setError(err instanceof Error ? err.message : "Authentication failed.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not send reset code.");
      }
      setInfo(
        data.devResetCode
          ? `Reset code issued! (Dev code: ${data.devResetCode})`
          : data.message
      );
      if (data.devResetCode) {
        setResetCode(data.devResetCode);
      }
      setView("reset");
    } catch (err) {
      if (err instanceof TypeError) {
        setError(
          "Backend API is offline. Start `cd backend; npm run dev` to test password reset."
        );
      } else {
        setError(err instanceof Error ? err.message : "Request failed.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);

    try {
      const res = await fetch(`${API_BASE}/api/auth/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code: resetCode, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not reset password.");
      }
      setInfo(data.message || "Password updated! Sign in with your new key.");
      setPassword("");
      setNewPassword("");
      setResetCode("");
      setView("login");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      {/* CONCEPT 2: BARKADA BOARDING PASS (2-Column Boxy Pixel Pop-Up) */}
      <div className="pixel-box grid w-full max-w-2xl grid-cols-1 border-slate-500 md:grid-cols-12">
        {/* LEFT COLUMN: BARKADA PASSPORT & PIXEL AVATAR PICKER */}
        <div className="flex flex-col justify-between border-b-2 border-dashed border-slate-600 bg-[#0d1830] p-5 md:col-span-5 md:border-b-0 md:border-r-2">
          <div>
            <div className="flex items-center gap-1.5 font-pixel text-[10px] font-bold tracking-widest text-amber-300">
              <PixelIcon name="map" className="h-3.5 w-3.5" />
              BARKADA PASSPORT
            </div>
            <div className="ambag-logo mt-1 font-pixel-arcade text-sm">
              AMBAGUP
            </div>
            <p className="mt-2.5 font-pixel-body text-xs text-slate-300">
              Pick your pixel badge to join trips, chat with your barkada, and
              fill the animated Money Pot.
            </p>
          </div>

          {/* Interactive Pixel Avatar Preview */}
          <div className="my-5 border-2 border-slate-700 bg-slate-950/90 p-3.5">
            <div className="flex items-center gap-3">
              <div
                className="flex h-11 w-11 shrink-0 items-center justify-center border-2 border-white font-pixel text-base font-bold text-slate-950 shadow-[3px_3px_0_#000]"
                style={{ backgroundColor: avatarColor }}
              >
                {previewInitial}
              </div>
              <div className="min-w-0">
                <div className="truncate font-pixel text-xs font-bold text-white">
                  {previewName}
                </div>
                <div className="mt-0.5 font-pixel text-[10px] text-emerald-400">
                  {view === "forgot" || view === "reset"
                    ? "■ RECOVERY MODE"
                    : "■ READY TO BOARD"}
                </div>
              </div>
            </div>

            <div className="mt-3 border-t border-slate-800 pt-2.5">
              <div className="mb-1.5 font-pixel text-[9px] text-slate-400">
                PICK BADGE COLOR
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AVATAR_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setAvatarColor(color)}
                    className={`h-5 w-5 border-2 transition-transform ${
                      avatarColor === color
                        ? "scale-110 border-white"
                        : "border-slate-800 hover:border-slate-400"
                    }`}
                    style={{ backgroundColor: color }}
                    aria-label={`Select badge color ${color}`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 pt-2.5 font-pixel text-[9px] tracking-wider text-slate-400">
            <span>GATE 08 • ALL WORLDS</span>
            <span className="text-sky-400">SECURED</span>
          </div>
        </div>

        {/* RIGHT COLUMN: SOCIAL + EMAIL + FORGOT PASSWORD */}
        <div className="flex flex-col justify-between p-5 md:col-span-7">
          <div>
            {/* Header Row */}
            <div className="flex items-center justify-between border-b-2 border-slate-800 pb-3">
              {view === "login" || view === "register" ? (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setView("login");
                    }}
                    className={`border-2 px-3 py-1 font-pixel text-[11px] font-bold ${
                      view === "login"
                        ? "border-amber-400 bg-amber-500/20 text-amber-200"
                        : "border-slate-700 bg-slate-950 text-slate-400 hover:text-white"
                    }`}
                  >
                    SIGN IN
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      resetMessages();
                      setView("register");
                    }}
                    className={`border-2 px-3 py-1 font-pixel text-[11px] font-bold ${
                      view === "register"
                        ? "border-amber-400 bg-amber-500/20 text-amber-200"
                        : "border-slate-700 bg-slate-950 text-slate-400 hover:text-white"
                    }`}
                  >
                    REGISTER
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    setView("login");
                  }}
                  className="font-pixel text-[11px] font-bold text-sky-300 hover:text-white"
                >
                  &lt;- BACK TO SIGN IN
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="border-2 border-slate-700 p-1 text-slate-400 hover:border-white hover:text-white"
                aria-label="Close login modal"
              >
                <PixelIcon name="close" className="h-4 w-4" />
              </button>
            </div>

            {/* Alerts */}
            {error && (
              <div className="mt-3 border-2 border-rose-500/80 bg-rose-950/60 px-3 py-2 font-pixel-body text-xs text-rose-200">
                {error}
              </div>
            )}
            {info && (
              <div className="mt-3 border-2 border-emerald-500/80 bg-emerald-950/60 px-3 py-2 font-pixel-body text-xs text-emerald-200">
                {info}
              </div>
            )}

            {/* LOGIN & REGISTER VIEWS */}
            {(view === "login" || view === "register") && (
              <div className="mt-4 space-y-3">
                {/* Social Buttons */}
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleSocialLogin("google")}
                  className="pixel-btn-dark flex w-full items-center justify-center gap-2 py-2 font-pixel text-xs font-bold disabled:opacity-60"
                >
                  <span className="bg-white px-1.5 py-0.5 font-pixel text-[10px] font-bold text-slate-950">
                    G
                  </span>
                  CONTINUE WITH GOOGLE
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSocialLogin("discord")}
                    className="pixel-btn-dark flex items-center justify-center gap-1.5 py-2 font-pixel text-[11px] font-bold disabled:opacity-60"
                  >
                    <span className="bg-[#5865F2] px-1.5 py-0.5 text-[10px] text-white">
                      D
                    </span>
                    DISCORD
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleSocialLogin("facebook")}
                    className="pixel-btn-dark flex items-center justify-center gap-1.5 py-2 font-pixel text-[11px] font-bold disabled:opacity-60"
                  >
                    <span className="bg-[#1877F2] px-1.5 py-0.5 text-[10px] text-white">
                      f
                    </span>
                    FACEBOOK
                  </button>
                </div>

                {/* Divider */}
                <div className="flex items-center gap-2 py-0.5 font-pixel text-[10px] text-slate-500">
                  <div className="h-0.5 flex-1 bg-slate-800" />
                  <span>OR EMAIL</span>
                  <div className="h-0.5 flex-1 bg-slate-800" />
                </div>

                {/* Email Form */}
                <form onSubmit={handleEmailAuth} className="space-y-2.5">
                  {view === "register" && (
                    <div>
                      <label className="block font-pixel text-[10px] text-slate-400">
                        NICKNAME
                      </label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. Mika"
                        className="mt-1 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block font-pixel text-[10px] text-slate-400">
                      EMAIL ADDRESS
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@barkada.ph"
                      className="mt-1 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between">
                      <label className="block font-pixel text-[10px] text-slate-400">
                        PASSWORD
                      </label>
                      {view === "login" && (
                        <button
                          type="button"
                          onClick={() => {
                            resetMessages();
                            setView("forgot");
                          }}
                          className="font-pixel text-[10px] text-sky-400 hover:text-sky-200 hover:underline"
                        >
                          FORGOT PASSWORD?
                        </button>
                      )}
                    </div>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="mt-1 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="pixel-btn-amber mt-1 w-full py-2.5 font-pixel text-xs font-bold tracking-wider disabled:opacity-60"
                  >
                    {loading
                      ? "CHECKING PASSPORT..."
                      : view === "register"
                      ? "ISSUE PASSPORT & JOIN"
                      : "STAMP PASSPORT & SIGN IN"}
                  </button>
                </form>
              </div>
            )}

            {/* FORGOT PASSWORD — STEP 1: REQUEST 6-DIGIT CODE */}
            {view === "forgot" && (
              <form onSubmit={handleForgotSubmit} className="mt-4 space-y-3">
                <div className="font-pixel text-xs font-bold text-amber-300">
                  FORGOT PASSWORD
                </div>
                <p className="font-pixel-body text-xs text-slate-300">
                  Enter the email linked to your Barkada Passport. We&apos;ll
                  generate a 6-digit recovery code.
                </p>
                <div>
                  <label className="block font-pixel text-[10px] text-slate-400">
                    EMAIL ADDRESS
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@barkada.ph"
                    className="mt-1 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white placeholder-slate-500 focus:border-amber-400 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="pixel-btn-amber w-full py-2.5 font-pixel text-xs font-bold tracking-wider disabled:opacity-60"
                >
                  {loading ? "ISSUING CODE..." : "SEND 6-DIGIT RESET CODE"}
                </button>
              </form>
            )}

            {/* FORGOT PASSWORD — STEP 2: ENTER CODE & NEW PASSWORD */}
            {view === "reset" && (
              <form onSubmit={handleResetSubmit} className="mt-4 space-y-3">
                <div className="font-pixel text-xs font-bold text-emerald-300">
                  SET NEW PASSWORD
                </div>
                <div>
                  <label className="block font-pixel text-[10px] text-slate-400">
                    6-DIGIT RESET CODE
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value)}
                    placeholder="123456"
                    className="mt-1 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel text-sm tracking-[0.3em] text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-pixel text-[10px] text-slate-400">
                    NEW PASSWORD
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="mt-1 w-full border-2 border-slate-700 bg-slate-950 px-3 py-2 font-pixel-body text-sm text-white focus:border-emerald-400 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="pixel-btn-amber w-full py-2.5 font-pixel text-xs font-bold tracking-wider disabled:opacity-60"
                >
                  {loading ? "UPDATING..." : "UPDATE PASSWORD"}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

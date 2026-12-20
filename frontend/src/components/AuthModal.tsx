"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Eye, EyeOff, Moon, Sun, X } from "lucide-react";
import Wordmark from "./Wordmark";
import "./auth.css";

// Only login is safe to replay after a dropped response. Never repeat account creation.
async function sendAuth(endpoint: string, body: unknown, signal: AbortSignal) {
  const attempts = endpoint === "login" ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 500));
    if (signal.aborted) throw signal.reason;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, 12000);
    let response: Response;
    let data;
    try {
      response = await fetch("/api/auth/" + endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
        cache: "no-store",
      });
      data = await response.json();
    } catch {
      if (signal.aborted || !navigator.onLine) break;
      continue;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    }
    if (!response.ok) throw new Error(data.error || "Please try again.");
    return data;
  }
  throw new Error(navigator.onLine
    ? "The AmbagUp account service didn’t respond. Please try again in a moment."
    : "You’re offline. Reconnect and try again.");
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatarColor: string;
  avatarUrl?: string | null;
  provider: string;
}

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (user: AuthUser, token: string) => void;
}

const screens = {
  login: ["Admit", "One", "Welcome back", "Sign in"],
  register: ["New", "Member", "Create account", "Create account"],
  forgot: ["Recovery", "Pass", "Forgot password?", "Send recovery code"],
  verify: ["Verify", "Code", "Enter recovery code", "Verify code"],
  reset: ["Reset", "Pass", "Set new password", "Update password"],
};
type View = keyof typeof screens;
type Session = { user: AuthUser; token: string };
const providers = ["Google", "Facebook", "Discord"] as const;
const colors = {
  Sky: "#38bdf8",
  Gold: "#fbbf24",
  Mint: "#4ade80",
  Pink: "#f472b6",
  Violet: "#a78bfa",
  Orange: "#fb923c",
};

function ProviderLogo({ name }: { name: (typeof providers)[number] }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      {name === "Google" ? (
        <>
          <path fill="#4285f4" d="M23.5 12.27c0-.83-.07-1.63-.21-2.4H12v4.54h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.27-2.09 3.58-5.17 3.58-8.75Z" />
          <path fill="#34a853" d="M12 24c3.24 0 5.95-1.07 7.92-2.98l-3.87-3a7.15 7.15 0 0 1-10.8-3.75H1.23v3.1A12 12 0 0 0 12 24Z" />
          <path fill="#fbbc05" d="M5.25 14.27a7.28 7.28 0 0 1 0-4.54V6.62H1.23a12 12 0 0 0 0 10.75Z" />
          <path fill="#ea4335" d="M12 4.75c1.76 0 3.33.6 4.57 1.79l3.41-3.41A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.23 6.62l4.02 3.11A7.15 7.15 0 0 1 12 4.75Z" />
        </>
      ) : name === "Facebook" ? (
        <>
          <circle cx="12" cy="12" r="12" fill="#1877f2" />
          <path fill="white" d="M10 23.8V15H7v-3.5h3V9q0-5 5-5l2.5.2v3.2h-1.8q-1.8 0-1.8 1.9v2.2h3.5l-.55 3.5H14v8.8q-2 .4-4 0Z" />
        </>
      ) : (
        <path fill="#5865f2" fillRule="evenodd" d="M20.3 4.4a19 19 0 0 0-4.8-1.5l-.62 1.26a17 17 0 0 0-5.76 0L8.5 2.9a19 19 0 0 0-4.8 1.5C.65 9 .04 13.41.2 17.67a20 20 0 0 0 5.9 3L7.4 18.6l-1.9-.92.5-.4a14 14 0 0 0 12 0l.5.4-1.9.92 1.3 2.07a20 20 0 0 0 5.9-3C24 13.4 23.35 9 20.3 4.4ZM8 15.6a2 2.35 0 1 0 0-4.7 2 2.35 0 1 0 0 4.7Zm8 0a2 2.35 0 1 0 0-4.7 2 2.35 0 1 0 0 4.7Z" />
      )}
    </svg>
  );
}

function Foil({ view }: { view: View }) {
  return (
    <div className="auth-foil" aria-hidden="true">
      <svg className="foil-lines" viewBox="0 0 340 520" preserveAspectRatio="xMidYMid slice">
        {[[320, 350], [45, 10], [0, 510]].map(([x, y]) => (
          <g key={x} transform={`translate(${x} ${y})`}>
            {Array.from({ length: 64 }, (_, i) => (
              <ellipse key={i} rx="218" ry="73" transform={`rotate(${i * 5.625}) translate(64 0)`} />
            ))}
          </g>
        ))}
      </svg>
      <Wordmark />
      <div key={view} className={"foil-title " + view}>
        <span>{screens[view][0]}</span> <span>{screens[view][1]}</span>
      </div>
      <div className="foil-code"><div className="barcode" />Group pass</div>
    </div>
  );
}

export default function AuthModal({ isOpen, onClose, onAuthenticated }: AuthModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [view, setView] = useState<View>("login");
  const [dark, setDark] = useState(false);
  const [avatarColor, setColor] = useState(colors.Sky);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [code, setCode] = useState("");
  const [recoverySessionToken, setRecoverySessionToken] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [show, setShow] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeProvider, setActiveProvider] = useState<(typeof providers)[number] | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const social = view === "login" || view === "register";
  const exchanged = useRef(false);
  const [oauthEnabled, setOauthEnabled] = useState<Record<"google" | "facebook" | "discord", boolean> | null>(null);

  useEffect(() => {
    fetch("/api/auth/providers")
      .then((response) => response.json())
      .then((data) =>
        setOauthEnabled({
          google: data.google === true,
          facebook: data.facebook === true,
          discord: data.discord === true,
        })
      )
      .catch(() => setOauthEnabled({ google: false, facebook: false, discord: false }));
  }, []);

  // Cooldown timer for password recovery resend
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  // Handle Google PKCE callback AND one-time email recovery link callback
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const recoveryToken = params.get("recovery_token");
    const recoveryEmail = params.get("email") || "";
    const oauthCode = params.get("code");

    if (exchanged.current) return;

    // 1. One-time email recovery link callback
    if (recoveryToken) {
      exchanged.current = true;
      history.replaceState(null, "", "/?login=1");
      if (recoveryEmail) setEmail(recoveryEmail);
      setView("forgot");
      setLoading(true);
      setError("");
      fetch("/api/auth/verify-recovery-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: recoveryToken, email: recoveryEmail || undefined }),
      })
        .then(async (response) => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data.recoverySessionToken) {
            setError(data.error || "This recovery link is invalid or expired. Please request a new one.");
            setView("forgot");
          } else {
            setEmail(data.email || recoveryEmail);
            setRecoverySessionToken(data.recoverySessionToken);
            setInfo("Recovery link verified. Choose a new password below.");
            setView("reset");
          }
        })
        .catch(() => {
          setError("Could not verify your recovery link. Please try requesting a new one.");
          setView("forgot");
        })
        .finally(() => setLoading(false));
      return;
    }

    // 2. Social OAuth PKCE callback (Google, Discord, Facebook)
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const oauthError = params.get("error") || hashParams.get("error");
    const oauthErrorDesc = params.get("error_description") || hashParams.get("error_description") || "";

    if (!oauthCode && !oauthError) return;
    exchanged.current = true;
    const verifier = sessionStorage.getItem("ambagup_pkce");
    const oauthProvider = (sessionStorage.getItem("ambagup_pkce_provider") || "google").toLowerCase();
    sessionStorage.removeItem("ambagup_pkce");
    sessionStorage.removeItem("ambagup_pkce_provider");
    history.replaceState(null, "", "/?login=1");
    const providerLabel = oauthProvider.charAt(0).toUpperCase() + oauthProvider.slice(1);

    if (oauthError) {
      const lowerErr = `${oauthError} ${oauthErrorDesc}`.toLowerCase();
      if (oauthError === "access_denied" || lowerErr.includes("cancel") || lowerErr.includes("denied")) {
        setError(`${providerLabel} sign-in was cancelled. You can try again or use another method.`);
      } else {
        setError(`${providerLabel} sign-in could not be completed. Please try again or use email.`);
      }
      return;
    }

    if (!oauthCode || !verifier) {
      setError(`${providerLabel} sign-in was interrupted. Please try again.`);
      return;
    }
    setLoading(true);
    fetch(`/api/auth/oauth/${encodeURIComponent(oauthProvider)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: oauthCode, verifier }),
    })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.token) setError(data.error || "Please try again.");
        else setSession(data);
      })
      .catch(() => setError("Couldn’t reach the sign-in service."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setDark(window.matchMedia("(prefers-color-scheme: dark)").matches);
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLElement>("h2")?.focus();
    return () => request.current?.abort();
  }, [isOpen]);

  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(() => {
      onAuthenticated(session.user, session.token);
    }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450);
    return () => window.clearTimeout(timer);
  }, [session, onAuthenticated]);

  function change(next: View, notice = "") {
    setError("");
    setInfo(notice);
    setPassword("");
    setConfirmPassword("");
    setCode("");
    if (next === "login" || next === "forgot") {
      setRecoverySessionToken("");
    }
    setShow(false);
    setShowConfirm(false);
    setView(next);
    dialog.current?.scrollTo(0, 0);
    dialog.current?.querySelector<HTMLElement>("h2")?.focus();
  }

  const pwRules = {
    len: password.length >= 8,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    digit: /[0-9]/.test(password),
    match: password.length > 0 && password === confirmPassword,
  };

  async function requestRecoveryCode() {
    if (loading || cooldown > 0) return;
    const trimmed = email.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
      setError("Please enter a valid email address.");
      return;
    }

    setLoading(true);
    setError("");
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, redirectOrigin: location.origin }),
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const retry = Number(response.headers.get("Retry-After"));
        if (retry > 0) setCooldown(retry);
        throw new Error(data.error || "Could not send recovery email. Please try again.");
      }
      setCooldown(Number(data.cooldownSeconds) || 60);
      change("verify", data.message);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof Error && !(err instanceof TypeError) && !(err instanceof SyntaxError)
            ? err.message
            : "Couldn’t reach AmbagUp. Check your connection and try again."
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setActiveProvider(null);
      }
    }
  }

  async function submit(provider?: (typeof providers)[number]) {
    if (loading || session) return;

    if (!provider && view === "forgot") {
      await requestRecoveryCode();
      return;
    }

    if (!provider && view === "reset") {
      if (!pwRules.len || !pwRules.upper || !pwRules.lower || !pwRules.digit) {
        setError("Password must be 8+ characters with an uppercase letter, lowercase letter, and number.");
        return;
      }
      if (!pwRules.match) {
        setError("Passwords do not match.");
        return;
      }
    }

    setLoading(true);
    setActiveProvider(provider ?? null);
    setError("");
    const controller = new AbortController();
    request.current = controller;

    const endpoint =
      provider
        ? `oauth/${provider.toLowerCase()}`
        : view === "verify"
          ? "verify-reset-code"
          : view === "reset"
            ? "reset-password"
            : view;

    const body = provider
      ? { redirectOrigin: location.origin }
      : view === "register"
        ? { name: name.trim(), email: email.trim(), password, avatarColor }
        : view === "login"
          ? { email: email.trim(), password }
          : view === "verify"
            ? { email: email.trim(), code: code.trim() }
            : {
                email: email.trim(),
                recoverySessionToken,
                newPassword: password,
                confirmPassword,
              };

    try {
      const data = await sendAuth(endpoint, body, controller.signal);
      if (provider) {
        if (location.origin !== data.origin) {
          location.assign(data.origin + "/?login=1");
          return;
        }
        sessionStorage.setItem("ambagup_pkce", data.verifier);
        sessionStorage.setItem("ambagup_pkce_provider", provider.toLowerCase());
        location.assign(data.url);
      } else if (view === "verify") {
        setRecoverySessionToken(data.recoverySessionToken || "");
        change("reset", "Code verified! Create your new password below.");
      } else if (view === "reset") {
        change("login", data.message || "Password updated! Sign in with your new password.");
      } else if (data.user?.id && data.token) {
        dialog.current?.scrollTo(0, 0);
        setSession({ user: data.user, token: data.token });
      } else {
        throw new Error("Sign-in could not be confirmed.");
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof Error && !(err instanceof TypeError) && !(err instanceof SyntaxError)
            ? err.message
            : "Couldn’t reach AmbagUp. Check your connection and try again."
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setActiveProvider(null);
      }
    }
  }

  if (!isOpen) return null;

  return (
    <dialog
      ref={dialog}
      className="auth-dialog"
      data-dark={dark}
      aria-labelledby="auth-title"
      onCancel={(e) => (session ? e.preventDefault() : onClose())}
    >
      <div
        className="auth-pass"
        data-success={!!session}
        onPointerMove={(e) => {
          if (e.pointerType !== "mouse") return;
          const rect = e.currentTarget.getBoundingClientRect();
          e.currentTarget.style.setProperty("--shine", ((e.clientX - rect.left) / rect.width) * 100 + "%");
        }}
      >
        <Foil view={view} />
        <div className="auth-panel">
          <div className="auth-tools">
            <button aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => setDark(!dark)}>
              {dark ? <Sun /> : <Moon />}
            </button>
            <button aria-label="Close" onClick={onClose}>
              <X />
            </button>
          </div>
          <h2 tabIndex={-1} id="auth-title">
            {screens[view][2]}
          </h2>
          {info && <p role="status">{info}</p>}
          {error && <p role="alert">{error}</p>}
          <fieldset disabled={loading || !!session} key={view}>
            {social && (
              <>
                <div className="auth-social">
                  {providers.map((provider) => {
                    const key = provider.toLowerCase() as "google" | "facebook" | "discord";
                    const isReady = oauthEnabled?.[key] === true;
                    const isConnecting = loading && activeProvider === provider;
                    return (
                      <button
                        key={provider}
                        type="button"
                        disabled={!isReady}
                        onClick={() => submit(provider)}
                        aria-describedby="demo-note"
                      >
                        <ProviderLogo name={provider} />
                        {isConnecting ? `Connecting to ${provider}…` : `Continue with ${provider}`}
                      </button>
                    );
                  })}
                </div>
                <p id="demo-note">
                  {!oauthEnabled
                    ? "Checking sign-in providers…"
                    : !oauthEnabled.google && !oauthEnabled.facebook && !oauthEnabled.discord
                      ? "Social sign-in is unavailable. Use your email below."
                      : ""}
                </p>
                <div className="auth-divider">or {view === "login" ? "sign in" : "register"} with email</div>
              </>
            )}

            {view === "forgot" && (
              <p>Enter your registered email address and we’ll send a 6-digit recovery code and one-time link.</p>
            )}
            {view === "verify" && (
              <p>Enter the 6-digit code sent to <strong>{email}</strong> (or click the link in your email).</p>
            )}
            {view === "reset" && (
              <p>Choose a strong new password for <strong>{email}</strong>.</p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {view === "register" && (
                <>
                  <input
                    aria-label="Nickname"
                    placeholder="Nickname"
                    autoComplete="nickname"
                    required
                    pattern=".*\S.*"
                    maxLength={40}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <div className="auth-colors">
                    Avatar
                    {Object.entries(colors).map(([label, color]) => (
                      <button
                        type="button"
                        key={color}
                        aria-label={label + " avatar"}
                        aria-pressed={color === avatarColor}
                        style={{ background: color }}
                        onClick={() => setColor(color)}
                      >
                        {color === avatarColor && <Check size={15} />}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {(view === "login" || view === "register" || view === "forgot") && (
                <input
                  type="email"
                  aria-label="Email address"
                  placeholder="Email address"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              )}

              {view === "verify" && (
                <input
                  aria-label="6-digit recovery code"
                  placeholder="6-digit verification code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  pattern="[0-9]{6}"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                />
              )}

              {(view === "login" || view === "register" || view === "reset") && (
                <div className="auth-password">
                  <input
                    type={show ? "text" : "password"}
                    required
                    minLength={view === "reset" ? 8 : 6}
                    aria-label={view === "reset" ? "New password" : "Password"}
                    placeholder={
                      view === "login"
                        ? "Password"
                        : view === "reset"
                          ? "New password (8+ characters)"
                          : "Password (6+ characters)"
                    }
                    autoComplete={view === "login" ? "current-password" : "new-password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShow(!show)}
                    aria-label={show ? "Hide password" : "Show password"}
                  >
                    {show ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              )}

              {view === "reset" && (
                <>
                  <div className="auth-password">
                    <input
                      type={showConfirm ? "text" : "password"}
                      required
                      minLength={8}
                      aria-label="Confirm new password"
                      placeholder="Confirm new password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm(!showConfirm)}
                      aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                    >
                      {showConfirm ? <EyeOff /> : <Eye />}
                    </button>
                  </div>
                  <ul className="auth-pw-rules" aria-label="Password requirements">
                    <li data-ok={pwRules.len}>{pwRules.len ? "✓" : "○"} At least 8 characters</li>
                    <li data-ok={pwRules.upper}>{pwRules.upper ? "✓" : "○"} One uppercase letter (A–Z)</li>
                    <li data-ok={pwRules.lower}>{pwRules.lower ? "✓" : "○"} One lowercase letter (a–z)</li>
                    <li data-ok={pwRules.digit}>{pwRules.digit ? "✓" : "○"} One number (0–9)</li>
                    <li data-ok={pwRules.match}>{pwRules.match ? "✓" : "○"} Passwords match</li>
                  </ul>
                </>
              )}

              {view === "login" && (
                <button className="auth-link" type="button" onClick={() => change("forgot")}>
                  Forgot password?
                </button>
              )}

              {view === "verify" && (
                <div className="auth-recovery-actions">
                  <button
                    type="button"
                    className="auth-link"
                    disabled={cooldown > 0}
                    onClick={requestRecoveryCode}
                  >
                    {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend recovery code"}
                  </button>
                  <button type="button" className="auth-link" onClick={() => change("forgot")}>
                    Change email
                  </button>
                </div>
              )}

              <button type="submit" disabled={view === "forgot" && cooldown > 0}>
                {loading
                  ? "Please wait…"
                  : view === "forgot" && cooldown > 0
                    ? `Wait ${cooldown}s`
                    : screens[view][3]}
              </button>
            </form>

            <div className="auth-switch">
              {view === "login" ? "New to AmbagUp? " : view === "register" ? "Already a member? " : ""}
              <button
                className="auth-link"
                onClick={() => change(view === "login" ? "register" : "login")}
              >
                {view === "login" ? "Create account" : social ? "Sign in" : "Back to sign in"}
              </button>
            </div>
          </fieldset>
        </div>
        {session && (
          <div className="auth-success" role="status">
            <strong>Access granted</strong>
            Welcome, {session.user.name}!
          </div>
        )}
      </div>
    </dialog>
  );
}

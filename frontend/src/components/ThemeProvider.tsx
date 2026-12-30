"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "ambagup_theme";

/**
 * Executed synchronously in <head> before first paint to prevent light/dark flash.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k="${THEME_STORAGE_KEY}";var raw=localStorage.getItem(k);var mode=(raw==="light"||raw==="dark"||raw==="system")?raw:"system";var dark=mode==="dark"||(mode==="system"&&window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches);var resolved=dark?"dark":"light";var r=document.documentElement;r.dataset.theme=resolved;r.dataset.themeMode=mode;r.classList.toggle("dark",dark);r.style.colorScheme=resolved;}catch(e){}})();`;

function normalizeMode(raw: unknown): ThemeMode {
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "system";
}

function getSystemResolved(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyThemeToDom(mode: ThemeMode, resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themeMode = mode;
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
}

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  mounted: boolean;
  setMode: (next: ThemeMode, options?: { syncAccount?: boolean }) => void;
  toggleLightDark: (options?: { syncAccount?: boolean }) => void;
  syncFromAccount: (accountTheme?: string | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

async function persistThemeToBackend(mode: ThemeMode) {
  if (typeof window === "undefined") return;
  const token = localStorage.getItem("ambagup_token");
  if (!token) return;
  try {
    await fetch("/api/auth/me", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ themePreference: mode }),
    });
  } catch {
    // Keep local preference working even if offline.
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>("system");
  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>("light");
  const [mounted, setMounted] = useState(false);

  const resolvedTheme: ResolvedTheme = mode === "system" ? systemTheme : mode;

  useEffect(() => {
    const stored = normalizeMode(localStorage.getItem(THEME_STORAGE_KEY));
    const sys = getSystemResolved();
    setModeState(stored);
    setSystemTheme(sys);
    applyThemeToDom(stored, stored === "system" ? sys : stored);
    setMounted(true);

    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onMediaChange = (e: MediaQueryListEvent) => {
      const nextSys: ResolvedTheme = e.matches ? "dark" : "light";
      setSystemTheme(nextSys);
      const currentMode = normalizeMode(localStorage.getItem(THEME_STORAGE_KEY));
      if (currentMode === "system") {
        applyThemeToDom("system", nextSys);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const nextMode = normalizeMode(e.newValue);
      const nextSys = getSystemResolved();
      setModeState(nextMode);
      setSystemTheme(nextSys);
      applyThemeToDom(nextMode, nextMode === "system" ? nextSys : nextMode);
    };

    mq?.addEventListener("change", onMediaChange);
    window.addEventListener("storage", onStorage);
    return () => {
      mq?.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    if (!mounted) return;
    applyThemeToDom(mode, resolvedTheme);
  }, [mode, resolvedTheme, mounted]);

  const setMode = useCallback(
    (next: ThemeMode, options?: { syncAccount?: boolean }) => {
      const normalized = normalizeMode(next);
      setModeState(normalized);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, normalized);
      } catch {
        // Ignore private browsing storage restrictions.
      }
      const nextResolved: ResolvedTheme =
        normalized === "system" ? getSystemResolved() : normalized;
      applyThemeToDom(normalized, nextResolved);
      if (options?.syncAccount) {
        void persistThemeToBackend(normalized);
      }
    },
    []
  );

  const toggleLightDark = useCallback(
    (options?: { syncAccount?: boolean }) => {
      const next: ThemeMode = resolvedTheme === "dark" ? "light" : "dark";
      setMode(next, options);
    },
    [resolvedTheme, setMode]
  );

  const syncFromAccount = useCallback((accountTheme?: string | null) => {
    if (accountTheme !== "light" && accountTheme !== "dark" && accountTheme !== "system") {
      return;
    }
    setModeState(accountTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, accountTheme);
    } catch {
      // Ignore storage errors.
    }
    const nextResolved: ResolvedTheme =
      accountTheme === "system" ? getSystemResolved() : accountTheme;
    applyThemeToDom(accountTheme, nextResolved);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      resolvedTheme,
      isDark: resolvedTheme === "dark",
      mounted,
      setMode,
      toggleLightDark,
      syncFromAccount,
    }),
    [mode, resolvedTheme, mounted, setMode, toggleLightDark, syncFromAccount]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}

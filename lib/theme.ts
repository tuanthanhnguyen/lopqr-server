import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";
const STORAGE_KEY = "lopqr.theme";

function getSystemTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getManualTheme(): Theme | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    /* ignore storage errors */
  }
  return null;
}

export function readStoredTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return getManualTheme() ?? getSystemTheme();
}

export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#181b27" : "#ffffff");
}

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readStoredTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const syncFromSystem = () => {
      if (getManualTheme() === null) {
        const next = getSystemTheme();
        setTheme(next);
        applyTheme(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        const next = e.newValue === "dark" || e.newValue === "light" ? e.newValue : getSystemTheme();
        setTheme(next);
        applyTheme(next);
      }
    };
    const onVisibility = () => {
      if (!document.hidden) syncFromSystem();
    };
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (mq) {
      if (typeof mq.addEventListener === "function") mq.addEventListener("change", syncFromSystem);
      else if (typeof mq.addListener === "function") mq.addListener(syncFromSystem);
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", syncFromSystem);
    document.addEventListener("visibilitychange", onVisibility);
    syncFromSystem();
    return () => {
      if (mq) {
        if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", syncFromSystem);
        else if (typeof mq.removeListener === "function") mq.removeListener(syncFromSystem);
      }
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", syncFromSystem);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(prev => {
      const next: Theme = prev === "dark" ? "light" : "dark";
      try {
        if (next === getSystemTheme()) localStorage.removeItem(STORAGE_KEY);
        else localStorage.setItem(STORAGE_KEY, next);
      } catch {
        /* ignore storage errors */
      }
      applyTheme(next);
      return next;
    });
  }, []);

  return { theme, setTheme, toggleTheme };
}

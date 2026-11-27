import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { api, getToken, setToken, setUnauthorizedHandler } from "../api/client";
import type { User } from "../api/types";

interface AuthApi {
  user: User | null;
  ready: boolean;
  login(name: string, password: string): Promise<void>;
  logout(): Promise<void>;
  isAdmin: boolean;
  isReviewer: boolean; // reviewer or admin
}

const AuthCtx = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setToken(null);
      setUser(null);
    });
    if (!getToken()) {
      setReady(true);
      return;
    }
    api.me().then(setUser, () => setToken(null)).finally(() => setReady(true));
  }, []);

  const login = useCallback(async (name: string, password: string) => {
    const r = await api.login(name, password);
    setToken(r.token);
    setUser(r.user);
  }, []);

  const logout = useCallback(async () => {
    try { await api.logout(); } catch { /* ignore */ }
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo<AuthApi>(() => ({
    user, ready, login, logout,
    isAdmin: user?.role === "admin",
    isReviewer: user?.role === "admin" || user?.role === "reviewer",
  }), [user, ready, login, logout]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthApi {
  const a = useContext(AuthCtx);
  if (!a) throw new Error("AuthProvider missing");
  return a;
}

export function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState(() => localStorage.getItem("oda.theme") ?? "dark");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("oda.theme", theme);
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))];
}

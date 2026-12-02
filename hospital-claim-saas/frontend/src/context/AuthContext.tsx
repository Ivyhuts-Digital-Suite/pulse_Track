import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { axiosClient } from "../api/axiosClient";
import type { SessionUser } from "../types";

interface AuthContextValue {
  user: SessionUser | null;
  token: string | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState(() => localStorage.getItem("accessToken"));
  const [user, setUser] = useState<SessionUser | null>(() => {
    const saved = localStorage.getItem("sessionUser");
    return saved ? (JSON.parse(saved) as SessionUser) : null;
  });

  async function login(email: string, password: string): Promise<void> {
    const response = await axiosClient.post<{ token: string; user: SessionUser }>("/auth/login", {
      email,
      password,
    });
    localStorage.setItem("accessToken", response.data.token);
    localStorage.setItem("sessionUser", JSON.stringify(response.data.user));
    setToken(response.data.token);
    setUser(response.data.user);
  }

  function logout(): void {
    localStorage.removeItem("accessToken");
    localStorage.removeItem("sessionUser");
    setToken(null);
    setUser(null);
  }

  const value = useMemo(() => ({ user, token, login, logout }), [user, token]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}

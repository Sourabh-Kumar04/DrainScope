"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { User } from "oidc-client-ts";
import { getActiveOidcUser, getOidcUserManager, OIDC_ENABLED, OIDC_WORKSPACE_CLAIM } from "./oidc-session";

function workspaceClaimFromAccessToken(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(window.atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="))) as Record<string, unknown>;
    const value = claims[OIDC_WORKSPACE_CLAIM];
    return typeof value === "string" && value.trim() ? value : null;
  } catch {
    return null;
  }
}

function safeReturnPath(value: unknown): string {
  if (
    typeof value !== "string"
    || !value.startsWith("/")
    || value.startsWith("//")
    || value.includes("\\")
  ) {
    return "/map";
  }
  try {
    const target = new URL(value, window.location.origin);
    if (target.origin !== window.location.origin || target.pathname === "/auth/callback") {
      return "/map";
    }
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/map";
  }
}

type Session = { configured: boolean; loading: boolean; user: User | null; error: string | null };
type OidcContextValue = Session & {
  workspaceId: string;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
};

const Context = createContext<OidcContextValue | null>(null);

export function OidcProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const callbackPromise = useRef<Promise<User> | null>(null);
  const [session, setSession] = useState<Session>({ configured: OIDC_ENABLED, loading: OIDC_ENABLED, user: null, error: null });

  useEffect(() => {
    const manager = getOidcUserManager();
    if (pathname !== "/auth/callback") callbackPromise.current = null;
    if (!manager) {
      setSession({ configured: false, loading: false, user: null, error: null });
      return;
    }
    let active = true;
    const update = (user: User | null) => {
      if (active) setSession({ configured: true, loading: false, user, error: null });
    };
    const onLoaded = (user: User) => update(user);
    const onUnloaded = () => update(null);
    const onExpired = () => {
      if (active) setSession((current) => ({ ...current, user: null, error: "Your sign-in expired. Sign in again to continue." }));
    };
    manager.events.addUserLoaded(onLoaded);
    manager.events.addUserUnloaded(onUnloaded);
    manager.events.addAccessTokenExpired(onExpired);
    void (async () => {
      try {
        if (pathname === "/auth/callback") {
          callbackPromise.current ??= manager.signinRedirectCallback();
          const user = await callbackPromise.current;
          update(user);
          const returnTo = typeof user.state === "object" && user.state && "returnTo" in user.state
            ? String((user.state as { returnTo: unknown }).returnTo)
            : "/map";
          router.replace(safeReturnPath(returnTo));
        } else {
          const user = await manager.getUser();
          update(user && !user.expired ? user : null);
        }
      } catch (error) {
        if (active) setSession({ configured: true, loading: false, user: null, error: error instanceof Error ? error.message : "Sign-in failed." });
      }
    })();
    return () => {
      active = false;
      manager.events.removeUserLoaded(onLoaded);
      manager.events.removeUserUnloaded(onUnloaded);
      manager.events.removeAccessTokenExpired(onExpired);
    };
  }, [pathname, router]);

  const login = useCallback(async () => {
    const manager = getOidcUserManager();
    if (!manager) return;
    const returnTo = `${window.location.pathname}${window.location.search}`;
    await manager.signinRedirect({ state: { returnTo } });
  }, []);
  const logout = useCallback(async () => { await getOidcUserManager()?.signoutRedirect(); }, []);
  const getAccessToken = useCallback(async () => {
    const user = await getActiveOidcUser();
    return user?.access_token ?? null;
  }, []);

  const value = useMemo<OidcContextValue>(() => {
    const claimed = session.user ? workspaceClaimFromAccessToken(session.user.access_token) : null;
    return {
      ...session,
      workspaceId: claimed ?? (session.configured ? "" : "default"),
      login,
      logout,
      getAccessToken,
    };
  }, [session, login, logout, getAccessToken]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useOidcSession(): OidcContextValue {
  const value = useContext(Context);
  if (!value) throw new Error("useOidcSession must be used within OidcProvider");
  return value;
}

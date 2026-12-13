import { UserManager, WebStorageStateStore, type User } from "oidc-client-ts";

export const OIDC_AUTHORITY = process.env.NEXT_PUBLIC_OIDC_AUTHORITY || "";
export const OIDC_CLIENT_ID = process.env.NEXT_PUBLIC_OIDC_CLIENT_ID || "";
export const OIDC_WORKSPACE_CLAIM = process.env.NEXT_PUBLIC_OIDC_WORKSPACE_CLAIM || "workspace_id";
export const OIDC_ENABLED = Boolean(OIDC_AUTHORITY && OIDC_CLIENT_ID);

let userManager: UserManager | null = null;

export function getOidcUserManager(): UserManager | null {
  if (typeof window === "undefined" || !OIDC_ENABLED) return null;
  if (!userManager) {
    const origin = window.location.origin;
    userManager = new UserManager({
      authority: OIDC_AUTHORITY,
      client_id: OIDC_CLIENT_ID,
      redirect_uri: `${origin}/auth/callback`,
      silent_redirect_uri: `${origin}/auth/silent-callback`,
      post_logout_redirect_uri: origin,
      response_type: "code",
      scope: process.env.NEXT_PUBLIC_OIDC_SCOPE || "openid profile email",
      automaticSilentRenew: true,
      monitorSession: false,
      userStore: new WebStorageStateStore({ store: window.sessionStorage }),
      stateStore: new WebStorageStateStore({ store: window.sessionStorage }),
    });
  }
  return userManager;
}

export async function getActiveOidcUser(): Promise<User | null> {
  const manager = getOidcUserManager();
  if (!manager) return null;
  const user = await manager.getUser();
  return user && !user.expired ? user : null;
}

import { getActiveOidcUser, OIDC_ENABLED } from "./oidc-session";

function readWorkspaceClaim(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(window.atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="))) as Record<string, unknown>;
    const claimName = process.env.NEXT_PUBLIC_OIDC_WORKSPACE_CLAIM || "workspace_id";
    const value = claims[claimName];
    return typeof value === "string" && value.trim() ? value : null;
  } catch {
    return null;
  }
}

export async function getApiAuthHeaders(): Promise<Record<string, string>> {
  if (!OIDC_ENABLED) return {};
  const user = await getActiveOidcUser();
  if (!user) return {};
  return { Authorization: `Bearer ${user.access_token}` };
}

export async function getApiWorkspaceId(): Promise<string> {
  if (!OIDC_ENABLED) return "default";
  const user = await getActiveOidcUser();
  return user ? readWorkspaceClaim(user.access_token) ?? "" : "";
}

/**
 * Lightweight browser snapshot cache backed by localStorage (with safe SSR & quota guards).
 * Keeps read-only catchment metadata (validation, methodology, sources, basins) usable on flaky mobile connections.
 */
const PREFIX = "ds_snap_v1:";

export function readSnapshot<T>(key: string, maxAgeMs = 30 * 60_000): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; data?: T };
    if (typeof parsed.at !== "number" || Date.now() - parsed.at > maxAgeMs) {
      window.localStorage.removeItem(`${PREFIX}${key}`);
      return null;
    }
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

export function writeSnapshot<T>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${PREFIX}${key}`, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Storage full or disabled — fail silently without interrupting UX.
  }
}

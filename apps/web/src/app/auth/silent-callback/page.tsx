"use client";

import { useEffect } from "react";
import { getOidcUserManager } from "@/lib/oidc-session";

export default function SilentAuthCallbackPage() {
  useEffect(() => {
    const manager = getOidcUserManager();
    if (!manager) return;
    void manager.signinSilentCallback().catch(() => {
      // The parent UserManager reports a failed renewal through its events.
    });
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#090D12] px-6 text-center text-[#E6EDF5]">
      <p className="font-mono text-sm uppercase tracking-widest">Refreshing session…</p>
    </main>
  );
}

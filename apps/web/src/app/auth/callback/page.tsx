"use client";

import { useOidcSession } from "@/lib/oidc-context";

export default function AuthCallbackPage() {
  const { error } = useOidcSession();
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#090D12] px-6 text-center text-[#E6EDF5]">
      <div>
        <h1 className="font-mono text-sm uppercase tracking-widest">Completing sign in</h1>
        <p className="mt-3 text-sm text-slate-400">{error ?? "Please wait…"}</p>
      </div>
    </main>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import "./globals.css";
import { OidcProvider } from "@/lib/oidc-context";
import { CatchmentProvider } from "@/lib/catchment-context";

export const metadata: Metadata = {
  title: "DrainScope — Pluvial Drainage & Flood Risk Studio",
  description: "Open-data urban hydrology, 3D pluvial flood screening, and street-level micro-drainage intelligence.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#090D12] font-sans text-[#E6EDF5] antialiased">
        <OidcProvider>
          <Suspense fallback={null}>
            <CatchmentProvider>{children}</CatchmentProvider>
          </Suspense>
        </OidcProvider>
      </body>
    </html>
  );
}

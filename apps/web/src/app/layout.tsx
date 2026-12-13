import type { Metadata } from "next";
import "./globals.css";
import { OidcProvider } from "@/lib/oidc-context";

export const metadata: Metadata = {
  title: "DrainScope — Pluvial Drainage & Flood Risk Studio",
  description:
    "Deterministic 3D urban flood susceptibility, downhill flow, NbS planning, and site screening for South Delhi.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-[#090D12] font-sans text-[#E6EDF5] antialiased">
        <OidcProvider>{children}</OidcProvider>
      </body>
    </html>
  );
}

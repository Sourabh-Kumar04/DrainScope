import type { Metadata } from "next";
import { Suspense } from "react";
import { JetBrains_Mono, Plus_Jakarta_Sans, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { OidcProvider } from "@/lib/oidc-context";
import { CatchmentProvider } from "@/lib/catchment-context";
import MotionRoot from "@/components/MotionRoot";

const fontSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-jakarta",
  display: "swap",
});

const fontDisplay = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const fontMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "DrainScope — 3D Delhi NCR Pluvial Flood & Drainage Studio",
  description: "Open-data urban hydrology, 3D pluvial flood screening, and street-level micro-drainage intelligence.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${fontSans.variable} ${fontDisplay.variable} ${fontMono.variable}`}
    >
      <body className="bg-[#04070D] font-sans text-[#E6EDF5] antialiased">
        <OidcProvider>
          <Suspense fallback={null}>
            <CatchmentProvider>
              <MotionRoot>{children}</MotionRoot>
            </CatchmentProvider>
          </Suspense>
        </OidcProvider>
      </body>
    </html>
  );
}

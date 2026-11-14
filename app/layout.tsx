import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import { PwaRegister } from "../components/pwa-register";
import { AnonymousUserBootstrap } from "../components/anonymous-user-bootstrap";
import { RouteInstallPrompt } from "../components/route-install-prompt";
import { AnalyticsBootstrap } from "../components/analytics-bootstrap";
import "./design-tokens.css";
import "./globals.css";

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: "variable",
  axes: ["opsz"],
  variable: "--font-play",
  fallback: ["Arial Rounded MT Bold", "Trebuchet MS", "Arial"],
  display: "swap"
});

export const metadata: Metadata = {
  title: "Candor",
  description: "A focused daily news digest with clear source comparison.",
  manifest: "/manifest.webmanifest",
  applicationName: "Candor",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Candor"
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" }
    ],
    apple: "/icons/apple-touch-icon.png"
  },
  robots: process.env.NOINDEX === "0" ? { index: true, follow: true } : { index: false, follow: false, noarchive: true }
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f7f7f4"
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={bricolage.variable}>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <AnonymousUserBootstrap />
        <AnalyticsBootstrap />
        <PwaRegister />
        <RouteInstallPrompt />
        {children}
      </body>
    </html>
  );
}

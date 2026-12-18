import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { PwaRegistration } from "@/components/PwaRegistration";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import "katex/dist/katex.min.css";
import "./globals.css";
import "./settings.css";
import "./sidebar.css";
import "./sidebar-menu.css";

const notoSansMono = localFont({
  src: "./fonts/NotoSansMono.ttf",
  variable: "--font-noto-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "SeekBrain",
  description: "SeekBrain scientific research workspace",
  applicationName: "SeekBrain",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/brand/seekbrain-icon-32-v2.png", sizes: "32x32", type: "image/png" },
      {
        url: "/brand/seekbrain-icon-192-v2.png",
        sizes: "192x192",
        type: "image/png",
      },
    ],
    apple: [
      {
        url: "/brand/seekbrain-icon-180-v2.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "SeekBrain",
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#141523" },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" translate="no" className={`${notoSansMono.variable} notranslate`} suppressHydrationWarning>
      <head>
        <meta name="google" content="notranslate" />
        <script
          dangerouslySetInnerHTML={{
            __html: THEME_INIT_SCRIPT,
          }}
        />
      </head>
      <body translate="no" className="notranslate" suppressHydrationWarning>
        {children}
        <PwaRegistration />
      </body>
    </html>
  );
}

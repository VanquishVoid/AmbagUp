import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AmbagUp — Who paid what?",
  description: "Track contributions and split group expenses with friends.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/hero/anton.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>{children}</body>
    </html>
  );
}

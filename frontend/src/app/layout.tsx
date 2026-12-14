import type { Metadata } from "next";
import { Pixelify_Sans, Press_Start_2P, Silkscreen } from "next/font/google";
import "./globals.css";

const pressStart = Press_Start_2P({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-press-start",
});

const silkscreen = Silkscreen({
  weight: ["400", "700"],
  subsets: ["latin"],
  variable: "--font-silkscreen",
});

const pixelify = Pixelify_Sans({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  variable: "--font-pixelify",
});

export const metadata: Metadata = {
  title: "AmbagUp — Pixel World for Barkada Trips, Group Chat & Money Pot",
  description:
    "Group expense tracker, animated Money Pot, and Messenger-style group chat for barkadas, classes, and trips.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${pressStart.variable} ${silkscreen.variable} ${pixelify.variable}`}
    >
      <body className="bg-[#05070e] text-[#f1f5f9] antialiased selection:bg-[#ff9e44] selection:text-[#05070e]">
        {children}
      </body>
    </html>
  );
}

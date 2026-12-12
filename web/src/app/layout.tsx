import type { Metadata } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import "./globals.css";

// next/font downloads these once at build time and serves them from our own
// site, so visitors' browsers never contact Google.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const serif = Source_Serif_4({ subsets: ["latin"], variable: "--font-source-serif", display: "swap" });

export const metadata: Metadata = {
  title: {
    default: "Verbatim: answers from your documents, with the exact quote",
    template: "%s · Verbatim",
  },
  description:
    "Upload your PDFs, Word files and notes, and ask questions in plain English. Every statement Verbatim shows comes with the exact quote it came from, checked before you see it.",
  openGraph: {
    title: "Verbatim: answers from your documents, with the exact quote",
    description:
      "Every statement comes with the exact quote it came from, checked before you see it. If Verbatim can't prove it, it says so.",
    siteName: "Verbatim",
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  );
}

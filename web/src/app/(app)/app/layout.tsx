import type { Metadata } from "next";
import type { ReactNode } from "react";

// The documents page is a client component, so its title is set here.
export const metadata: Metadata = { title: "Your documents" };

export default function DocumentsLayout({ children }: { children: ReactNode }) {
  return children;
}

import type { ReactNode } from "react";
import { SiteFooter } from "@/components/Brand";
import { SiteHeader } from "@/components/SiteHeader";

// The public pages: home and privacy.
export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      {children}
      <SiteFooter />
    </>
  );
}

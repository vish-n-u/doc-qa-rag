import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

// Every signed-in page shares the app header. The header reads the current
// address (to highlight the active tab), which Next.js requires to sit inside
// a loading boundary.
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<p className="mx-auto max-w-5xl px-6 py-12 text-sm text-slate-500">Loading...</p>}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}

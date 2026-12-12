import type { Metadata } from "next";
import { Suspense } from "react";
import { DocumentView } from "@/components/DocumentView";

// The document id comes from the address, which is only known in the browser,
// so the view is wrapped in a loading boundary (Next.js requires this).
// No file name in the title: it would end up in browser history and tab lists.
export const metadata: Metadata = { title: "Document" };

export default function DocumentPage() {
  return (
    <Suspense fallback={<main className="mx-auto my-12 max-w-3xl px-4 text-sm">Loading...</main>}>
      <DocumentView />
    </Suspense>
  );
}

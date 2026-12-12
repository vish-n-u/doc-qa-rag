import type { Metadata } from "next";
import { Suspense } from "react";
import { AskView } from "@/components/AskView";

// The chat id lives in the address (/ask?chat=...), so a refresh or a link
// reopens the same chat. Reading it needs a Suspense boundary in Next.js 16.
export const metadata: Metadata = { title: "Ask" };

export default function AskPage() {
  return (
    <Suspense fallback={<main className="mx-auto my-12 max-w-3xl px-4 text-sm">Loading...</main>}>
      <AskView />
    </Suspense>
  );
}

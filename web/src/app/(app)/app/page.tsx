"use client";

import Link from "next/link";
import { useState } from "react";
import { Documents } from "@/components/Documents";

// The signed-in home: your documents. AppShell (the layout) makes sure there is
// a session; the API checks it again on every request.
export default function AppHome() {
  const [ready, setReady] = useState<number | null>(null);

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">Your documents</h1>
          <p className="mt-1 text-slate-600">Upload files, then ask questions about them.</p>
        </div>
        {ready ? (
          <Link className="btn btn-primary" href="/ask">
            Ask a question
          </Link>
        ) : (
          <span className="flex flex-col items-end gap-1">
            <span className="btn btn-primary cursor-not-allowed opacity-50" aria-disabled="true">
              Ask a question
            </span>
            {ready === 0 && <span className="text-xs text-slate-500">Upload a document to start asking.</span>}
          </span>
        )}
      </div>

      <Documents onReadyCount={setReady} />
    </main>
  );
}

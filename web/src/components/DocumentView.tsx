"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { errorMessage, flagWarnings, pageLabel, type DocumentDetail } from "@/lib/api";

// Shows every chunk the worker made from one document, with its page range,
// so you can check the chunking by eye.
export function DocumentView() {
  const params = useParams<{ id: string }>();
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/documents/${encodeURIComponent(params.id)}`)
      .then(async (res) => {
        if (!res.ok) {
          setError(res.status === 404 ? "Document not found." : await errorMessage(res));
          return;
        }
        setDoc((await res.json()) as DocumentDetail);
      })
      .catch(() => setError("Could not load this document. Please refresh."));
  }, [params.id]);

  // Links from answers point at one passage (#chunk-...). Moving between pages
  // inside the app doesn't jump to it by itself, so highlight and scroll here.
  const [targetId, setTargetId] = useState<string | null>(null);
  useEffect(() => {
    if (!doc) return;
    const hash = window.location.hash.slice(1);
    if (!hash.startsWith("chunk-")) return;
    setTargetId(hash);
    document.getElementById(hash)?.scrollIntoView({ block: "start" });
  }, [doc]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <Link className="link text-sm" href="/app">
        &larr; Back to documents
      </Link>
      {error && (
        <p role="alert" className="notice-error mt-6">
          {error}
        </p>
      )}
      {!doc && !error && <p className="mt-6 text-sm text-slate-500">Loading...</p>}
      {doc && (
        <>
          <h1 className="mt-4 text-3xl font-semibold break-words">{doc.filename}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {doc.chunks.length} passages{doc.pageCount !== null && ` from ${doc.pageCount} pages`}
            {doc.version > 1 && ` · version ${doc.version}`}
          </p>
          {doc.status === "replaced" && (
            <p className="notice-warn mt-4">
              This is an older version of the file. It has been replaced and is no longer used for answers.
            </p>
          )}
          <p className="mt-4 text-sm text-slate-600">
            This is the text Verbatim searches, split into the passages that answers quote from.
          </p>
          <ol className="mt-6 space-y-4">
            {doc.chunks.map((chunk) => (
              <li
                key={chunk.id}
                id={`chunk-${chunk.id}`}
                className={`card scroll-mt-20 p-5 ${
                  targetId === `chunk-${chunk.id}` ? "border-brand bg-brand-soft ring-2 ring-brand/30" : ""
                }`}
              >
                <div className="mb-3 flex flex-wrap gap-x-3 text-xs font-medium text-slate-500">
                  <span>Passage {chunk.index + 1}</span>
                  <span>{pageLabel(chunk.pageStart, chunk.pageEnd)}</span>
                  <span>{chunk.tokenCount} tokens</span>
                </div>
                {/* Plain text only: document text is never rendered as HTML. */}
                {flagWarnings(chunk.flags).map((warning) => (
                  <p key={warning} className="notice-warn mb-3 text-xs">
                    {warning}
                  </p>
                ))}
                <p className="text-sm leading-relaxed whitespace-pre-wrap break-words text-slate-800">{chunk.content}</p>
              </li>
            ))}
          </ol>
        </>
      )}
    </main>
  );
}

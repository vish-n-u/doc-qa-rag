"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  errorMessage,
  findQuote,
  flagWarnings,
  lastHeading,
  pageLabel,
  recallQuote,
  type DocumentDetail,
} from "@/lib/api";

// Each passage is stored starting with its section heading (it helps search).
// The heading is already shown above the text, so don't repeat it.
function withoutHeadingLine(content: string, heading: string | null): string {
  if (!heading) return content;
  const [first, ...rest] = content.split("\n");
  return first?.trim() === heading.trim() ? rest.join("\n").trimStart() : content;
}

// The text Verbatim read from one document, in reading order, so you can see
// a quote in its context. A link from an answer (#chunk-...) highlights the
// part that was quoted.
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

  // Moving between pages inside the app doesn't jump to #chunk-... by itself,
  // so highlight and scroll here.
  const [targetId, setTargetId] = useState<string | null>(null);
  const [targetQuote, setTargetQuote] = useState<string | null>(null);
  useEffect(() => {
    if (!doc) return;
    const hash = window.location.hash.slice(1);
    if (!hash.startsWith("chunk-")) return;
    setTargetId(hash);
    setTargetQuote(recallQuote(hash.slice("chunk-".length)));
  }, [doc]);
  // Once the highlight is drawn, bring the quote itself (or else its passage) into view.
  useEffect(() => {
    if (!targetId) return;
    const el = document.getElementById("quoted-text") ?? document.getElementById(targetId);
    el?.scrollIntoView({ block: "center" });
  }, [targetId, targetQuote]);

  // Back to wherever you came from (usually an answer), or to the documents.
  function goBack() {
    if (window.history.length > 1) window.history.back();
    else window.location.assign("/app");
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <button className="link text-sm" onClick={goBack}>
        &larr; Back
      </button>
      {error && (
        <div className="mt-6">
          <p role="alert" className="notice-error">
            {error}
          </p>
          <Link className="link mt-4 inline-block text-sm" href="/app">
            Go to your documents
          </Link>
        </div>
      )}
      {!doc && !error && <p className="mt-6 text-sm text-slate-500">Loading...</p>}
      {doc && (
        <>
          <h1 className="mt-4 text-3xl font-semibold break-words">{doc.filename}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {doc.pageCount !== null ? `${doc.pageCount} ${doc.pageCount === 1 ? "page" : "pages"}` : "No page numbers"}
            {doc.version > 1 && ` · Version ${doc.version}`}
          </p>
          {doc.status === "replaced" && (
            <p className="notice-warn mt-4">
              This is an older version of the file. It has been replaced and is no longer used for answers.
            </p>
          )}
          <p className="mt-4 text-sm text-slate-600">
            This is the text Verbatim read from your file. Answers quote from it word for word.
            {targetId && " The part quoted in your answer is highlighted."}
          </p>

          <ol className="mt-8 space-y-3">
            {doc.chunks.map((chunk, i) => {
              const quoted = targetId === `chunk-${chunk.id}`;
              const text = withoutHeadingLine(chunk.content, chunk.heading);
              // The exact quote inside the passage, when we know it and can find it.
              const range = quoted && targetQuote ? findQuote(text, targetQuote) : null;
              const where = pageLabel(chunk.pageStart, chunk.pageEnd);
              // Only label a passage when its page or section changes, so the
              // text reads like a document rather than a list of boxes.
              const prev = doc.chunks[i - 1];
              const newPlace =
                !prev || prev.pageStart !== chunk.pageStart || prev.pageEnd !== chunk.pageEnd || prev.heading !== chunk.heading;
              return (
                <li
                  key={chunk.id}
                  id={`chunk-${chunk.id}`}
                  className={`scroll-mt-20 rounded-xl px-5 py-4 ${
                    !quoted ? "bg-white" : range ? "bg-amber-50/40 ring-1 ring-amber-200" : "bg-amber-50 ring-2 ring-amber-300"
                  }`}
                >
                  {(newPlace || quoted) && (
                    <p className="mb-2 flex flex-wrap items-center gap-x-2 text-xs font-medium text-slate-500">
                      {chunk.pageStart !== null && <span>{where}</span>}
                      {chunk.heading && (
                        <span title={chunk.heading}>
                          {chunk.pageStart !== null && "· "}
                          {lastHeading(chunk.heading)}
                        </span>
                      )}
                      {quoted && (
                        <span className="rounded-full bg-amber-200 px-2 py-0.5 text-amber-900">Quoted in your answer</span>
                      )}
                    </p>
                  )}
                  {flagWarnings(chunk.flags).map((warning) => (
                    <p key={warning} className="notice-warn mb-3 text-xs">
                      {warning}
                    </p>
                  ))}
                  {/* Plain text only: document text is never rendered as HTML. */}
                  <p className="text-[0.95rem] leading-relaxed whitespace-pre-wrap break-words text-slate-800">
                    {range ? (
                      <>
                        {text.slice(0, range[0])}
                        <mark id="quoted-text" className="rounded bg-amber-200 px-0.5 text-slate-900">
                          {text.slice(range[0], range[1])}
                        </mark>
                        {text.slice(range[1])}
                      </>
                    ) : (
                      text
                    )}
                  </p>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </main>
  );
}

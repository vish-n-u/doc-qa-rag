"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, type DocumentSummary } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md";
const MAX_BYTES = 25 * 1024 * 1024;

// An upload that looks like an existing file, waiting for the user to say
// whether it's a new version. We never decide that for them.
type Lookalike = { file: File; existing: { id: string; filename: string } };

// Tells the page how many documents are ready, so it can turn Ask on or off.
export function Documents({ onReadyCount }: { onReadyCount?: (ready: number) => void }) {
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [lookalike, setLookalike] = useState<Lookalike | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/documents");
    if (!res.ok) {
      setError(await errorMessage(res));
      return;
    }
    const body = (await res.json()) as { documents: DocumentSummary[] };
    setDocuments(body.documents);
    onReadyCount?.(body.documents.filter((d) => d.status === "ready").length);
  }, [onReadyCount]);

  useEffect(() => {
    void load();
  }, [load]);

  // While anything is processing, check again every 3 seconds.
  const anyProcessing = documents?.some((d) => d.status === "processing") ?? false;
  useEffect(() => {
    if (!anyProcessing) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [anyProcessing, load]);

  // Runs one action, shows its error if any, and refreshes the list.
  async function run(action: () => Promise<Response>): Promise<Response | null> {
    setBusy(true);
    setError(null);
    try {
      const res = await action();
      if (!res.ok && res.status !== 409) setError(await errorMessage(res));
      await load();
      return res;
    } catch {
      setError("Couldn't reach the server. Please try again.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function uploadFile(file: File, options: { replaces?: string; keepBoth?: boolean } = {}) {
    // A quick check here saves a pointless upload. The server checks again.
    if (file.size > MAX_BYTES) {
      setError("Files can be at most 25 MB.");
      return;
    }
    const form = new FormData();
    if (options.replaces) form.append("replaces", options.replaces);
    if (options.keepBoth) form.append("keepBoth", "true");
    form.append("file", file);
    const res = await run(() => fetch("/api/documents", { method: "POST", body: form }));
    if (!res) return;
    if (res.status === 409) {
      const body = (await res.json()) as { error?: string; lookalike?: Lookalike["existing"] };
      if (body.lookalike) setLookalike({ file, existing: body.lookalike });
      else setError(body.error ?? "Please try again.");
      return;
    }
    if (res.ok) {
      setLookalike(null);
    }
  }

  async function replace(doc: DocumentSummary, file: File) {
    const ok = window.confirm(
      `Replace "${doc.filename}" with "${file.name}"?\n\nFrom now on only the new version will be used for answers, even while it is processing.`,
    );
    if (ok) await uploadFile(file, { replaces: doc.id });
  }

  async function remove(doc: DocumentSummary) {
    const ok = window.confirm(
      `Delete "${doc.filename}"?\n\nThis permanently deletes the file, all its versions, and every question and answer that cited it. It can't be undone.`,
    );
    if (ok) await run(() => fetch(`/api/documents/${doc.id}`, { method: "DELETE" }));
  }

  function chooseFile(file: File | undefined) {
    setError(null);
    setLookalike(null);
    if (file) void uploadFile(file);
  }

  return (
    <section className="mt-8">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!busy) chooseFile(e.dataTransfer.files[0]);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
          dragging ? "border-brand bg-brand-soft" : "border-slate-300 bg-white hover:border-brand hover:bg-brand-soft/40"
        } ${busy ? "pointer-events-none opacity-60" : ""}`}
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft text-brand" aria-hidden>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16V4M6 10l6-6 6 6M4 20h16" />
          </svg>
        </span>
        <span className="mt-3 font-medium text-slate-900">{busy ? "Uploading..." : "Drop a file here, or click to choose one"}</span>
        <span className="mt-1 text-sm text-slate-500">PDF, DOCX, TXT or MD · up to 25 MB and 300 pages</span>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label="Choose a file to upload"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            chooseFile(file);
          }}
        />
      </label>

      {lookalike && (
        <div role="alertdialog" className="notice-warn mt-4 p-4">
          <p className="font-medium">Is this a new version?</p>
          <p className="mt-1">
            &ldquo;{lookalike.file.name}&rdquo; looks like &ldquo;{lookalike.existing.filename}&rdquo;, which you already
            uploaded.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void uploadFile(lookalike.file, { replaces: lookalike.existing.id })}
            >
              Yes, replace the old version
            </button>
            <button
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => void uploadFile(lookalike.file, { keepBoth: true })}
            >
              No, keep both
            </button>
            <button className="btn btn-sm text-slate-600 hover:text-slate-900" onClick={() => setLookalike(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="notice-error mt-4">
          {error}
        </p>
      )}

      <div className="mt-8">
        {documents === null ? (
          <p className="text-sm text-slate-500">Loading...</p>
        ) : documents.length === 0 ? (
          <div className="card p-10 text-center">
            <p className="font-serif text-lg text-slate-900">No documents yet</p>
            <p className="mt-1 text-sm text-slate-500">Upload your first file above. It takes a minute or so to process.</p>
          </div>
        ) : (
          <ul className="card divide-y divide-slate-100">
            {documents.map((doc) => (
              <DocumentRow
                key={doc.id}
                doc={doc}
                busy={busy}
                onReplace={(file) => void replace(doc, file)}
                onDelete={() => void remove(doc)}
                onRetry={() => void run(() => fetch(`/api/documents/${doc.id}/retry`, { method: "POST" }))}
                onRestore={() => void run(() => fetch(`/api/documents/${doc.id}/restore`, { method: "POST" }))}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function DocumentRow(props: {
  doc: DocumentSummary;
  busy: boolean;
  onReplace: (file: File) => void;
  onDelete: () => void;
  onRetry: () => void;
  onRestore: () => void;
}) {
  const { doc, busy } = props;
  const replaceInput = useRef<HTMLInputElement>(null);

  return (
    <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
      <div className="flex min-w-0 gap-3">
        <span
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[0.65rem] font-semibold text-slate-600"
          aria-hidden
        >
          {doc.fileType.toUpperCase()}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {doc.status === "ready" ? (
              <Link className="truncate font-medium text-slate-900 hover:text-brand" href={`/documents/${doc.id}`}>
                {doc.filename}
              </Link>
            ) : (
              <span className="truncate font-medium text-slate-900">{doc.filename}</span>
            )}
            <StatusBadge status={doc.status} />
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {doc.version > 1 && `Version ${doc.version} · `}
            {doc.pageCount !== null && `${doc.pageCount} pages · `}
            {doc.status === "ready" ? `${doc.chunkCount} passages` : `Uploaded ${new Date(doc.createdAt).toLocaleDateString()}`}
          </p>
          {doc.status === "failed" && doc.errorMessage && <p className="mt-2 text-sm text-red-700">{doc.errorMessage}</p>}
          {doc.status === "failed" && doc.hasOlderVersion && (
            <p className="mt-1 text-sm text-slate-600">
              This new version failed, so no version of this file is being used for answers. Retry it, or go back to
              the previous version.
            </p>
          )}
          {doc.status === "ready" && doc.pagesWithoutText.length > 0 && (
            <p className="mt-2 text-sm text-slate-500">
              {doc.pagesWithoutText.length === 1
                ? `Page ${doc.pagesWithoutText[0]} has no text we could read. It may be blank, or an image we couldn't make out. Nothing on it is used for answers.`
                : `Pages ${doc.pagesWithoutText.join(", ")} have no text we could read. They may be blank, or images we couldn't make out. Nothing on them is used for answers.`}
            </p>
          )}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
        {doc.status === "failed" && (
          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={props.onRetry}>
            Retry
          </button>
        )}
        {doc.status === "failed" && doc.hasOlderVersion && (
          <button className="btn btn-secondary btn-sm" disabled={busy} onClick={props.onRestore}>
            Restore old version
          </button>
        )}
        {doc.status !== "processing" && (
          <>
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => replaceInput.current?.click()}>
              New version
            </button>
            <input
              ref={replaceInput}
              type="file"
              accept={ACCEPT}
              className="hidden"
              aria-label={`New version of ${doc.filename}`}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) props.onReplace(file);
              }}
            />
          </>
        )}
        <button className="btn btn-danger btn-sm" disabled={busy} onClick={props.onDelete}>
          Delete
        </button>
      </div>
    </li>
  );
}

function StatusBadge({ status }: { status: DocumentSummary["status"] }) {
  const styles = {
    processing: "bg-amber-50 text-amber-800 ring-amber-200",
    ready: "bg-emerald-50 text-emerald-800 ring-emerald-200",
    failed: "bg-red-50 text-red-800 ring-red-200",
  } as const;
  const labels = { processing: "Processing", ready: "Ready", failed: "Failed" } as const;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${styles[status]}`}>
      {status === "processing" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" aria-hidden />}
      {labels[status]}
    </span>
  );
}

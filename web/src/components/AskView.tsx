"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useChats } from "@/components/AppShell";
import { errorMessage, flagWarnings, lastHeading, pageLabel, rememberQuote, type DocumentSummary } from "@/lib/api";

type Claim = {
  claim: string;
  quote: string;
  chunkId: string;
  documentId: string;
  filename: string;
  pageStart: number | null;
  pageEnd: number | null;
  heading: string | null;
  flags: string[];
  // The cited file has since been replaced by a newer version.
  fromOlderVersion: boolean;
  // Claims with the same number were checked to contradict each other; null otherwise.
  conflictGroup: number | null;
};

type Answer = {
  standaloneQuestion: string;
  status: "answered" | "partial" | "not_found";
  removed: number;
  mayBeIncomplete: boolean;
  claims: Claim[];
};

type Turn = { question: string; status: "checking" | "done" | "error"; answer?: Answer; error?: string };

type SavedQuestion = {
  text: string;
  standaloneText: string | null;
  status: "answered" | "partial" | "not_found" | "error" | null;
  removed: number;
  mayBeIncomplete: boolean;
  claims: Claim[];
};

// Where the quote is: page and section ("Page 13 · Travel update"). The
// section is shown because the meaning check may use it to tell what a quote
// is about. The full heading path appears on hover.
function where(claim: Claim): string {
  const section = claim.heading ? lastHeading(claim.heading) : "";
  if (claim.pageStart === null) return section;
  return [pageLabel(claim.pageStart, claim.pageEnd), section].filter(Boolean).join(" · ");
}

// Turns a saved question back into what the page shows. Questions that never
// got a checked answer show as errors, never as "not found".
function savedToTurn(q: SavedQuestion): Turn {
  if (q.status === "answered" || q.status === "partial" || q.status === "not_found") {
    return {
      question: q.text,
      status: "done",
      answer: {
        standaloneQuestion: q.standaloneText ?? q.text,
        status: q.status,
        removed: q.removed,
        mayBeIncomplete: q.mayBeIncomplete,
        claims: q.claims,
      },
    };
  }
  return { question: q.text, status: "error", error: "We couldn't check an answer for this question." };
}

export function AskView() {
  const router = useRouter();
  const chatId = useSearchParams().get("chat");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const busy = turns.at(-1)?.status === "checking";
  // Questions need at least one ready document (the API refuses otherwise).
  const [library, setLibrary] = useState<{ ready: number; processing: number } | null>(null);

  const loadLibrary = useCallback(async () => {
    const res = await fetch("/api/documents");
    if (!res.ok) return;
    const { documents } = (await res.json()) as { documents: DocumentSummary[] };
    setLibrary({
      ready: documents.filter((d) => d.status === "ready").length,
      processing: documents.filter((d) => d.status === "processing").length,
    });
  }, []);
  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);
  // While the only documents are still processing, check again every 3 seconds,
  // so the question box appears as soon as one is ready.
  const waitingForFirst = library !== null && library.ready === 0 && library.processing > 0;
  useEffect(() => {
    if (!waitingForFirst) return;
    const timer = setInterval(() => void loadLibrary(), 3000);
    return () => clearInterval(timer);
  }, [waitingForFirst, loadLibrary]);
  const canAsk = library !== null && library.ready > 0;

  // The sidebar's chat list, refreshed after each question.
  const { reloadChats } = useChats();

  // Opening a saved chat (or a new one) loads its questions and answers.
  useEffect(() => {
    setLoadError(null);
    if (chatId === null) {
      setTurns([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/chats/${chatId}`);
      if (cancelled) return;
      if (!res.ok) {
        setTurns([]);
        setLoadError(res.status === 404 ? "Chat not found." : await errorMessage(res));
        return;
      }
      const body = (await res.json()) as { questions: SavedQuestion[] };
      jumpNext.current = true;
      // Keeps a question that is still being checked on screen.
      setTurns((current) => (current.some((t) => t.status === "checking") ? current : body.questions.map(savedToTurn)));
    })();
    return () => {
      cancelled = true;
    };
  }, [chatId]);

  // Scrolls to the bottom when a question is asked, when its answer arrives and
  // when a chat is opened, so the newest message is always in view.
  // Opening a saved chat jumps straight to the end; new messages glide there.
  // canAsk is included because the question box appears once the document
  // list has loaded, which can be after the chat, and makes the page longer.
  const lastStatus = turns.at(-1)?.status;
  const jumpNext = useRef(true);
  useEffect(() => {
    if (turns.length === 0) return;
    const behavior = jumpNext.current ? "instant" : "smooth";
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior });
  }, [turns.length, lastStatus, canAsk]);

  function updateLast(change: Partial<Turn>) {
    setTurns((all) => all.map((t, i) => (i === all.length - 1 ? { ...t, ...change } : t)));
  }

  async function ask(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const question = draft.trim();
    if (question === "" || busy) return;
    setDraft("");
    jumpNext.current = false;
    setTurns((all) => [...all, { question, status: "checking" }]);

    try {
      let id = chatId;
      if (id === null) {
        const created = await fetch("/api/chats", { method: "POST" });
        if (!created.ok) {
          updateLast({ status: "error", error: await errorMessage(created) });
          return;
        }
        id = ((await created.json()) as { id: string }).id;
      }

      const res = await fetch(`/api/chats/${id}/questions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question }),
      });
      if (!res.ok) {
        updateLast({ status: "error", error: await errorMessage(res) });
      } else {
        updateLast({ status: "done", answer: (await res.json()) as Answer });
      }
      // Puts the chat in the address bar, so a refresh keeps it.
      if (chatId === null) router.replace(`/ask?chat=${id}`);
      void reloadChats();
    } catch {
      updateLast({ status: "error", error: "Couldn't reach the server. Please try again." });
    }
  }

  const gate = library !== null && library.ready === 0;
  const empty = canAsk && turns.length === 0 && !loadError;
  const questionBox = (
    <QuestionBox
      value={draft}
      onChange={setDraft}
      onSubmit={() => void ask()}
      busy={busy}
      placeholder={turns.length === 0 ? "Ask a question about your documents" : "Ask a follow-up"}
    />
  );

  return (
    <main className="flex min-h-[calc(100dvh-3.5rem)] flex-1 flex-col md:min-h-dvh">
      <div className="mx-auto w-full max-w-3xl flex-1 px-4 sm:px-6">
        {loadError && (
          <p role="alert" className="notice-error mt-10">
            {loadError}
          </p>
        )}

        {gate && (
          <div className="flex min-h-[70dvh] flex-col items-center justify-center text-center">
            <p className="font-serif text-2xl text-slate-900">
              {library.processing > 0 ? "Your document is still processing" : "Upload a document first"}
            </p>
            <p className="mt-2 max-w-md text-slate-500">
              {library.processing > 0
                ? "You can ask questions as soon as it's marked Ready. This usually takes a minute or so."
                : "Verbatim answers only from your own documents, so there's nothing to ask about yet."}
            </p>
            <Link className="btn btn-primary mt-6" href="/app">
              {library.processing > 0 ? "Check your documents" : "Upload a document"}
            </Link>
          </div>
        )}

        {/* An empty chat: the question box sits in the middle, like a search page. */}
        {empty && (
          <div className="flex min-h-[70dvh] flex-col items-center justify-center">
            <h1 className="text-center font-serif text-3xl text-slate-900">What would you like to know?</h1>
            <p className="mt-2 text-center text-slate-500">
              Answers come only from your {library!.ready === 1 ? "document" : `${library!.ready} documents`}, each
              backed by an exact quote.
            </p>
            <div className="mt-8 w-full">{questionBox}</div>
          </div>
        )}

        <ol className="space-y-8 pt-8 pb-6">
          {turns.map((turn, i) => (
            <li key={i} className="space-y-4">
              <div className="flex justify-end">
                <p className="max-w-[85%] rounded-3xl bg-slate-100 px-5 py-2.5 whitespace-pre-wrap break-words text-slate-900">
                  {turn.question}
                </p>
              </div>
              <div className="flex gap-3">
                <AssistantMark />
                <div className="min-w-0 flex-1 pt-0.5">
                  {turn.status === "checking" && <Checking />}
                  {turn.status === "error" && (
                    <p role="alert" className="notice-error">
                      {turn.error}
                    </p>
                  )}
                  {turn.status === "done" && turn.answer && <AnswerView turn={turn} answer={turn.answer} />}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </div>

      {/* Once the chat has started, the question box stays at the bottom. */}
      {canAsk && !empty && (
        <div className="sticky bottom-0 bg-gradient-to-t from-white from-70% to-transparent pt-6 pb-4">
          <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
            {questionBox}
            <p className="mt-2 text-center text-xs text-slate-400">
              Every statement is checked against an exact quote. Anything that can&apos;t be verified is left out.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}

// The question box: grows with the text, Enter sends, Shift+Enter adds a line.
function QuestionBox(props: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  placeholder: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
  }, [props.value]);

  // On computers, keep the cursor in the box: when it appears and after each
  // answer. Not on phones, where it would pop the keyboard over the answer.
  useEffect(() => {
    if (!props.busy && window.matchMedia("(pointer: fine)").matches) ref.current?.focus({ preventScroll: true });
  }, [props.busy]);

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing: don't send while typing with an input method (e.g. Japanese).
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      props.onSubmit();
    }
  }

  const canSend = !props.busy && props.value.trim() !== "";
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
      className="flex items-end gap-2 rounded-3xl border border-slate-300 bg-white p-2 pl-5 shadow-sm focus-within:border-slate-400"
    >
      <textarea
        ref={ref}
        rows={1}
        className="max-h-[200px] flex-1 resize-none bg-transparent py-2 text-slate-900 placeholder:text-slate-400 focus:outline-none"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={props.placeholder}
        maxLength={1000}
        aria-label="Your question"
      />
      <button
        type="submit"
        disabled={!canSend}
        aria-label="Ask"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-white transition-colors hover:bg-brand-hover disabled:bg-slate-200 disabled:text-slate-400"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 19V5M5 12l7-7 7 7" />
        </svg>
      </button>
    </form>
  );
}

// Shown while an answer is being made. Nothing is shown before every check
// has passed, so this says what's happening and why it takes a while. It
// doesn't claim a step has finished: the server answers in one go.
function Checking() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status">
      <p className="flex items-center gap-2 text-slate-600">
        <span className="h-2 w-2 animate-pulse rounded-full bg-brand" aria-hidden />
        Searching your documents and checking sources...
      </p>
      {slow && (
        <p className="mt-1 text-sm text-slate-400">
          Every statement is checked against its exact quote before you see it, so this can take up to half a minute.
        </p>
      )}
      <div className="mt-4 space-y-2" aria-hidden>
        <div className="h-3 w-11/12 animate-pulse rounded bg-slate-100" />
        <div className="h-3 w-4/5 animate-pulse rounded bg-slate-100" />
        <div className="h-3 w-2/3 animate-pulse rounded bg-slate-100" />
      </div>
    </div>
  );
}

// The small Verbatim mark next to each answer.
function AssistantMark() {
  return (
    <span
      aria-hidden
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand font-serif text-xl leading-none text-white"
    >
      <span className="mt-1.5">&ldquo;</span>
    </span>
  );
}

// Everything here is rendered as plain text: React escapes it, and nothing from
// the model or documents becomes a link, image or HTML. The only links are ones
// we build ourselves from ids.
function AnswerView({ turn, answer }: { turn: Turn; answer: Answer }) {
  return (
    <div>
      {answer.standaloneQuestion !== turn.question && (
        <p className="mb-2 text-xs text-slate-500">Understood as: {answer.standaloneQuestion}</p>
      )}
      {answer.status === "not_found" ? (
        <p className="text-slate-800">I couldn&apos;t find this in your documents.</p>
      ) : (
        <div className="space-y-5">
          {toBlocks(answer.claims).map((block, k) =>
            block.length === 1 ? (
              <ClaimView key={k} claim={block[0]!} showFile={false} />
            ) : (
              // The wording here is ours, never the model's: the model only
              // flagged the pair, and a second check confirmed they contradict.
              <div key={k} className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                <p className="font-medium text-amber-900">Your documents differ on this</p>
                <p className="mt-0.5 text-sm text-amber-800">
                  These statements can&apos;t both be true. Check which one applies, for example which document is
                  newer.
                </p>
                <div className="mt-4 space-y-5">
                  {block.map((c, j) => (
                    <ClaimView key={j} claim={c} showFile />
                  ))}
                </div>
              </div>
            ),
          )}
        </div>
      )}
      {answer.status === "partial" && (
        <p className="notice-warn mt-4">
          Part of the answer couldn&apos;t be verified against your documents, so it isn&apos;t shown.
        </p>
      )}
      {answer.mayBeIncomplete && answer.status !== "not_found" && (
        <p className="notice-warn mt-4">This list may be incomplete: only the most relevant passages were checked.</p>
      )}
    </div>
  );
}

// Splits claims into blocks to show: one claim on its own, or a run of
// claims that share a conflict group (the server puts them next to each other).
function toBlocks(claims: Claim[]): Claim[][] {
  const blocks: Claim[][] = [];
  for (const claim of claims) {
    const last = blocks.at(-1);
    if (claim.conflictGroup !== null && last?.[0]?.conflictGroup === claim.conflictGroup) last.push(claim);
    else blocks.push([claim]);
  }
  return blocks;
}

// The file name is shown in the source (one click away). Inside a "documents
// differ" box it is shown up front too, so the two sides can be told apart.
function ClaimView({ claim: c, showFile }: { claim: Claim; showFile: boolean }) {
  return (
    <div>
      {c.fromOlderVersion && (
        <p className="mb-3 rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-700">
          From an older version of {c.filename}. The file has been replaced since, so this may be out of date.
        </p>
      )}
      <p className="leading-relaxed text-slate-800">
        {showFile && <span className="text-slate-500">According to {c.filename}: </span>}
        {c.claim}
      </p>
      {flagWarnings(c.flags).map((warning) => (
        <p key={warning} className="notice-warn mt-3 text-xs">
          {warning}
        </p>
      ))}
      {/* The quote is the proof; it's one click away so the answer stays easy to read. */}
      <details className="group mt-2">
        <summary className="link inline-flex cursor-pointer list-none items-center gap-1 text-xs select-none [&::-webkit-details-marker]:hidden">
          <span className="group-open:hidden">Show source</span>
          <span className="hidden group-open:inline">Hide source</span>
          <span aria-hidden className="transition-transform group-open:rotate-180">&#9662;</span>
        </summary>
        <blockquote className="quote mt-2 whitespace-pre-wrap break-words">&ldquo;{c.quote}&rdquo;</blockquote>
        <Link
          className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-md text-xs text-slate-600 hover:text-brand"
          href={`/documents/${c.documentId}#chunk-${c.chunkId}`}
          onClick={() => rememberQuote(c.chunkId, c.quote)}
          title={c.heading ? `${c.filename} · ${c.heading}` : c.filename}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
            <path d="M14 3v5h5" />
          </svg>
          <span className="truncate">
            <span className="font-medium text-slate-800">{c.filename}</span>
            {where(c) && ` · ${where(c)}`}
          </span>
          <span aria-hidden>&rarr;</span>
        </Link>
      </details>
    </div>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";

// The public home page. Every promise here matches what the app actually does;
// keep it that way when editing (see README "How it works").
export default function HomePage() {
  return (
    <main>
      <Hero />
      <Principles />
      <HowItWorks />
      <Privacy />
      <Honest />
      <Faq />
      <FinalCall />
    </main>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden bg-gradient-to-b from-brand-soft to-white">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 py-20 lg:grid-cols-2 lg:py-28">
        <div>
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-brand-line bg-white px-3 py-1 text-xs font-medium text-brand">
            <CheckIcon /> Every answer quoted and checked
          </p>
          <h1 className="text-4xl leading-tight font-semibold tracking-tight sm:text-5xl">
            Answers from your documents, <span className="text-brand">with the exact quote.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-600">
            Upload your contracts, handbooks, reports and notes, then ask in plain English. Verbatim shows each
            statement next to the exact words it came from, and checks them before you see anything. If it
            can&apos;t prove an answer, it tells you instead of guessing.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/signup" className="btn btn-primary px-6 py-3 text-base">
              Create your account
            </Link>
            <Link href="/#how-it-works" className="btn btn-secondary px-6 py-3 text-base">
              See how it works
            </Link>
          </div>
          <p className="mt-4 text-sm text-slate-500">PDF, Word, text and Markdown files. Your documents stay yours.</p>
        </div>
        <ExampleAnswer />
      </div>
    </section>
  );
}

// A static, made-up example of what an answer looks like.
function ExampleAnswer() {
  return (
    <figure className="card mx-auto w-full max-w-lg p-6 lg:rotate-1" aria-label="Example of an answer">
      <p className="text-xs font-medium tracking-wide text-slate-400 uppercase">You asked</p>
      <p className="mt-1 font-medium text-slate-900">How long is the notice period if I resign?</p>
      <div className="mt-5 space-y-4">
        <div>
          <p className="text-sm text-slate-700">
            The notice period is 2 months.
          </p>
          <blockquote className="quote mt-2">&ldquo;Either party may end this contract by giving 2 months&apos; written notice.&rdquo;</blockquote>
          <p className="mt-1 text-xs text-brand">Employment-Contract.pdf, page 4</p>
        </div>
        <div>
          <p className="text-sm text-slate-700">
            During probation, the notice period is 1 week.
          </p>
          <blockquote className="quote mt-2">&ldquo;During the probation period, the notice period is 1 week.&rdquo;</blockquote>
          <p className="mt-1 text-xs text-brand">Employment-Contract.pdf, page 4</p>
        </div>
      </div>
      <figcaption className="mt-5 flex items-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
        <span className="text-emerald-600">
          <CheckIcon />
        </span>
        Quotes found in the document · numbers matched · meaning checked
      </figcaption>
    </figure>
  );
}

function Principles() {
  return (
    <Section
      eyebrow="Why Verbatim"
      title="Built for answers you can act on"
      intro="A confident wrong answer is worse than no answer. So Verbatim shows its proof, checks it, and stays quiet when it can't."
    >
      <div className="grid gap-6 md:grid-cols-3">
        <Feature icon={<QuoteIcon />} title="Every statement has a quote">
          Each part of an answer comes with the exact words from your document and a link to the page or section,
          so you can check it in seconds.
        </Feature>
        <Feature icon={<ShieldIcon />} title="Checked before you see it">
          Each quote must really appear in the cited passage, word for word, and every number must match. A second
          check confirms the quote supports the statement. Anything that fails is left out.
        </Feature>
        <Feature icon={<SearchIcon />} title="“Not found” instead of a guess">
          If the exact figure, name or date you asked about isn&apos;t in your documents, Verbatim says so. It never
          swaps in something similar, and it won&apos;t play along with a false premise.
        </Feature>
      </div>
    </Section>
  );
}

function HowItWorks() {
  const steps = [
    {
      title: "Upload your documents",
      body: "PDF, Word, text or Markdown, up to 25 MB and 300 pages each. Tables are kept intact, and scanned pages are read too, clearly labelled.",
    },
    {
      title: "Ask in plain English",
      body: "Ask a question, then a follow-up. Verbatim searches your documents by meaning and by exact words, so both “time off for a new baby” and “Invoice 4471” work.",
    },
    {
      title: "Read the proof",
      body: "Get short statements, each with its quote and a link to where it came from. If documents disagree, you see both sides.",
    },
  ];
  return (
    <Section id="how-it-works" eyebrow="How it works" title="Three steps, no guesswork" tinted>
      <ol className="grid gap-6 md:grid-cols-3">
        {steps.map((step, i) => (
          <li key={step.title} className="card p-6">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand font-serif text-lg text-white">
              {i + 1}
            </span>
            <h3 className="mt-4 text-xl font-semibold">{step.title}</h3>
            <p className="mt-2 leading-relaxed text-slate-600">{step.body}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Privacy() {
  const points = [
    {
      title: "Only you can see your documents",
      body: "Your files, questions and answers are visible to your account only. Access is enforced twice: in our code and again inside the database itself.",
    },
    {
      title: "Deleted means gone",
      body: "Delete a document and its file, every version, and every answer that used it are removed together. Delete your account and everything in it goes.",
    },
    {
      title: "Old versions never answer",
      body: "Upload a new version and the old one stops being used straight away. Earlier answers that relied on it are clearly labelled.",
    },
    {
      title: "One processor, no extras",
      body: "Document text is sent to OpenAI only to read your files and answer your questions. No other outside service sees it, and no tracking runs inside the app.",
    },
  ];
  return (
    <Section
      id="privacy"
      eyebrow="Privacy"
      title="Your documents stay yours"
      intro="Upload with confidence. Here is exactly what happens to your files."
    >
      <div className="grid gap-6 sm:grid-cols-2">
        {points.map((p) => (
          <div key={p.title} className="flex gap-4">
            <span className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">
              <LockIcon />
            </span>
            <div>
              <h3 className="text-lg font-semibold">{p.title}</h3>
              <p className="mt-1 leading-relaxed text-slate-600">{p.body}</p>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-10 text-sm text-slate-500">
        More detail on our{" "}
        <Link className="link" href="/privacy">
          privacy page
        </Link>
        .
      </p>
    </Section>
  );
}

function Honest() {
  const limits = [
    "It will sometimes say “not found” when the answer is there in different words. Rephrasing usually helps.",
    "For “list every…” questions over long documents, it reads the most relevant passages and warns that the list may be incomplete.",
    "Text read from scanned pages can't be checked against the original, so it is marked “unverified scan”.",
    "It answers from your documents only. It doesn't search the web or do calculations across documents.",
  ];
  return (
    <Section eyebrow="Straight talk" title="What Verbatim won't do" tinted>
      <ul className="grid gap-4 md:grid-cols-2">
        {limits.map((limit) => (
          <li key={limit} className="card flex gap-3 p-5 text-slate-700">
            <span className="mt-0.5 text-slate-400">
              <InfoIcon />
            </span>
            {limit}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Faq() {
  const items = [
    {
      q: "Which files can I upload?",
      a: "PDF, Word (DOCX), plain text and Markdown files, up to 25 MB and 300 pages each. Tables, including ones that run across pages, are kept together. Scanned pages are read and labelled as unverified.",
    },
    {
      q: "Why did it say “I couldn't find this in your documents”?",
      a: "Either the answer isn't in your files, or Verbatim couldn't prove it with an exact quote. We prefer saying so over guessing. Try rephrasing, or check that the right document is uploaded and marked Ready.",
    },
    {
      q: "Can anyone else see my documents?",
      a: "No. Everything you upload, ask and receive is tied to your account. Asking for someone else's document returns “not found”, as if it didn't exist.",
    },
    {
      q: "What happens when I replace a document?",
      a: "From the moment you confirm, only the new version is used. If the new version fails to process, you choose whether to retry or restore the old one. Older answers are labelled “from an older version”.",
    },
    {
      q: "Is there a limit?",
      a: "Each account can ask up to 50 questions and upload up to 20 files per day.",
    },
    {
      q: "Where does my data go?",
      a: "Files are stored in our database. To read them and answer questions, their text is sent to OpenAI. No other outside service receives your document text.",
    },
  ];
  return (
    <Section id="faq" eyebrow="FAQ" title="Questions, answered">
      <div className="mx-auto max-w-3xl divide-y divide-slate-200 border-y border-slate-200">
        {items.map((item) => (
          <details key={item.q} className="group py-5">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-slate-900">
              {item.q}
              <span className="text-slate-400 transition-transform group-open:rotate-45" aria-hidden>
                +
              </span>
            </summary>
            <p className="mt-3 leading-relaxed text-slate-600">{item.a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}

function FinalCall() {
  return (
    <section className="bg-brand">
      <div className="mx-auto max-w-4xl px-6 py-20 text-center">
        <h2 className="text-3xl font-semibold text-white sm:text-4xl">Stop rereading. Start asking.</h2>
        <p className="mx-auto mt-4 max-w-2xl text-lg text-blue-100">
          Upload a document and get your first quoted, checked answer in a few minutes.
        </p>
        <Link href="/signup" className="btn mt-8 bg-white px-6 py-3 text-base text-brand hover:bg-brand-soft">
          Create your account
        </Link>
      </div>
    </section>
  );
}

function Section(props: {
  id?: string;
  eyebrow: string;
  title: string;
  intro?: string;
  tinted?: boolean;
  children: ReactNode;
}) {
  return (
    <section id={props.id} className={`scroll-mt-16 ${props.tinted ? "bg-paper" : "bg-white"}`}>
      <div className="mx-auto max-w-6xl px-6 py-20">
        <div className="mb-12 max-w-2xl">
          <p className="text-sm font-semibold tracking-wide text-brand uppercase">{props.eyebrow}</p>
          <h2 className="mt-2 text-3xl font-semibold sm:text-4xl">{props.title}</h2>
          {props.intro && <p className="mt-4 text-lg leading-relaxed text-slate-600">{props.intro}</p>}
        </div>
        {props.children}
      </div>
    </section>
  );
}

function Feature({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="card p-6">
      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-soft text-brand">{icon}</span>
      <h3 className="mt-4 text-xl font-semibold">{title}</h3>
      <p className="mt-2 leading-relaxed text-slate-600">{children}</p>
    </div>
  );
}

// Small inline icons, so we don't need an icon library.
const iconProps = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};
function CheckIcon() {
  return (
    <svg {...iconProps} width={14} height={14}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
function QuoteIcon() {
  return (
    <svg {...iconProps}>
      <path d="M7 7h4v4c0 3-1.5 5-4 6M15 7h4v4c0 3-1.5 5-4 6" />
    </svg>
  );
}
function ShieldIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
function SearchIcon() {
  return (
    <svg {...iconProps}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}
function LockIcon() {
  return (
    <svg {...iconProps} width={16} height={16}>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
function InfoIcon() {
  return (
    <svg {...iconProps} width={18} height={18}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

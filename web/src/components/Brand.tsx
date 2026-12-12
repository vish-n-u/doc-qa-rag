import Link from "next/link";

// The Verbatim wordmark: an opening quote mark and the name in serif.
export function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="group inline-flex items-center gap-2" aria-label="Verbatim home">
      <span
        aria-hidden
        className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand font-serif text-2xl leading-none text-white"
      >
        <span className="mt-2">&ldquo;</span>
      </span>
      <span className="font-serif text-xl font-semibold tracking-tight text-slate-900">Verbatim</span>
    </Link>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-200 bg-paper">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-10 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2">
          <Logo />
          <p>Answers from your documents, with the exact quote.</p>
        </div>
        <nav className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Footer">
          <Link className="hover:text-slate-900" href="/#how-it-works">
            How it works
          </Link>
          <Link className="hover:text-slate-900" href="/#faq">
            FAQ
          </Link>
          <Link className="hover:text-slate-900" href="/privacy">
            Privacy
          </Link>
          <Link className="hover:text-slate-900" href="/login">
            Log in
          </Link>
        </nav>
      </div>
    </footer>
  );
}

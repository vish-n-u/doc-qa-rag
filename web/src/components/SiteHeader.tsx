"use client";

import Link from "next/link";
import { authClient } from "@/lib/auth-client";
import { Logo } from "./Brand";

// Header for the public pages. Signed-in visitors get a way straight back in.
export function SiteHeader() {
  const { data: session, isPending } = authClient.useSession();

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/90 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6">
        <Logo />
        <nav className="flex items-center gap-2 text-sm sm:gap-6" aria-label="Main">
          <Link className="hidden text-slate-600 hover:text-slate-900 sm:inline" href="/#how-it-works">
            How it works
          </Link>
          <Link className="hidden text-slate-600 hover:text-slate-900 sm:inline" href="/#privacy">
            Privacy
          </Link>
          <Link className="hidden text-slate-600 hover:text-slate-900 sm:inline" href="/#faq">
            FAQ
          </Link>
          {!isPending && session ? (
            <Link className="btn btn-primary" href="/app">
              Open Verbatim
            </Link>
          ) : (
            <>
              <Link className="btn text-slate-700 hover:text-slate-900" href="/login">
                Log in
              </Link>
              <Link className="btn btn-primary" href="/signup">
                Get started
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

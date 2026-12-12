"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { authClient } from "@/lib/auth-client";

export type ChatSummary = { id: string; firstQuestion: string; createdAt: string };

// The chat list lives here, in the sidebar, but the Ask page has to refresh it
// after a new question. This context lets it do that.
const ChatsContext = createContext<{ reloadChats: () => Promise<void> }>({ reloadChats: async () => {} });
export const useChats = () => useContext(ChatsContext);

// Frame for every signed-in page: a sidebar with new chat, past chats,
// documents and a link to the account page, plus a redirect to the login page for visitors
// without a session. The API checks the session on every request anyway; this
// only saves people from an empty page.
export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: session, isPending } = authClient.useSession();
  const [chats, setChats] = useState<ChatSummary[]>([]);
  // Phones only: whether the sidebar is slid in.
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!isPending && !session) router.replace("/login");
  }, [isPending, session, router]);

  const reloadChats = useCallback(async () => {
    const res = await fetch("/api/chats");
    if (res.ok) setChats(((await res.json()) as { chats: ChatSummary[] }).chats);
  }, []);
  const signedIn = session !== null && session !== undefined;
  useEffect(() => {
    if (signedIn) void reloadChats();
  }, [signedIn, reloadChats]);

  // Closes the phone menu after moving to another page.
  useEffect(() => setMenuOpen(false), [pathname, searchParams]);

  async function logOut() {
    await authClient.signOut();
    router.push("/");
  }

  if (!session) {
    return <p className="px-6 py-12 text-sm text-slate-500">Loading...</p>;
  }

  return (
    <ChatsContext.Provider value={{ reloadChats }}>
      <div className="flex min-h-dvh bg-white">
        {/* Phones: a dark backdrop behind the slid-in sidebar. */}
        {menuOpen && (
          <button
            className="fixed inset-0 z-30 bg-slate-900/30 md:hidden"
            aria-label="Close menu"
            onClick={() => setMenuOpen(false)}
          />
        )}
        <Sidebar
          open={menuOpen}
          chats={chats}
          name={session.user.name}
          email={session.user.email}
          onClose={() => setMenuOpen(false)}
          onLogOut={logOut}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Phones: a slim bar with the menu button, since the sidebar is hidden. */}
          <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-3 md:hidden">
            <button
              className="rounded-lg p-2 text-slate-700 hover:bg-slate-100"
              aria-label="Open menu"
              onClick={() => setMenuOpen(true)}
            >
              <MenuIcon />
            </button>
            <span className="font-serif text-lg font-semibold">Verbatim</span>
            <Link href="/ask" className="rounded-lg p-2 text-slate-700 hover:bg-slate-100" aria-label="New chat">
              <PlusIcon />
            </Link>
          </header>
          {children}
        </div>
      </div>
    </ChatsContext.Provider>
  );
}

function Sidebar(props: {
  open: boolean;
  chats: ChatSummary[];
  name: string;
  email: string;
  onClose: () => void;
  onLogOut: () => void;
}) {
  const pathname = usePathname();
  const activeChat = useSearchParams().get("chat");
  const onDocuments = pathname === "/app" || pathname.startsWith("/documents");

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-slate-200 bg-slate-50 transition-transform md:sticky md:top-0 md:h-dvh md:w-64 md:translate-x-0 ${
        props.open ? "translate-x-0" : "-translate-x-full"
      }`}
      aria-label="Sidebar"
    >
      <div className="flex h-14 items-center justify-between px-4">
        <Link href="/ask" className="flex items-center gap-2" aria-label="Verbatim">
          <span
            aria-hidden
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand font-serif text-xl leading-none text-white"
          >
            <span className="mt-1.5">&ldquo;</span>
          </span>
          <span className="font-serif text-lg font-semibold tracking-tight text-slate-900">Verbatim</span>
        </Link>
        <button
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 md:hidden"
          aria-label="Close menu"
          onClick={props.onClose}
        >
          <CloseIcon />
        </button>
      </div>

      <nav className="space-y-0.5 px-2" aria-label="App">
        <SidebarLink href="/ask" active={pathname === "/ask" && activeChat === null} icon={<PlusIcon />}>
          New chat
        </SidebarLink>
        <SidebarLink href="/app" active={onDocuments} icon={<FileIcon />}>
          Documents
        </SidebarLink>
      </nav>

      <nav className="mt-5 min-h-0 flex-1 overflow-y-auto px-2 pb-4" aria-label="Past chats">
        {props.chats.length === 0 ? (
          <p className="px-3 py-2 text-xs text-slate-400">Your chats will appear here.</p>
        ) : (
          groupByDate(props.chats).map(([label, chats]) => (
            <div key={label} className="mt-4 first:mt-0">
              <p className="px-3 pb-1 text-xs font-medium text-slate-400">{label}</p>
              <ul className="space-y-0.5">
                {chats.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/ask?chat=${c.id}`}
                      title={c.firstQuestion}
                      className={`block truncate rounded-lg px-3 py-1.5 text-sm transition-colors ${
                        c.id === activeChat ? "bg-slate-200 text-slate-900" : "text-slate-700 hover:bg-slate-200/60"
                      }`}
                      aria-current={c.id === activeChat ? "page" : undefined}
                    >
                      {c.firstQuestion}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </nav>

      <div className="flex items-center gap-1 border-t border-slate-200 p-2">
        <Link
          href="/account"
          className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1.5 transition-colors ${
            pathname === "/account" ? "bg-slate-200" : "hover:bg-slate-200/60"
          }`}
          aria-current={pathname === "/account" ? "page" : undefined}
          title="Account"
        >
          <span
            aria-hidden
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-sm font-semibold text-brand uppercase"
          >
            {(props.name.trim() || props.email).charAt(0)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-slate-900">{props.name.trim() || "Account"}</span>
            <span className="block truncate text-xs text-slate-500">{props.email}</span>
          </span>
        </Link>
        <button
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
          onClick={props.onLogOut}
          aria-label="Log out"
          title="Log out"
        >
          <LogOutIcon />
        </button>
      </div>
    </aside>
  );
}

function SidebarLink(props: { href: string; active: boolean; icon: ReactNode; children: ReactNode }) {
  return (
    <Link
      href={props.href}
      className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
        props.active ? "bg-slate-200 text-slate-900" : "text-slate-700 hover:bg-slate-200/60"
      }`}
      aria-current={props.active ? "page" : undefined}
    >
      <span className="text-slate-500">{props.icon}</span>
      {props.children}
    </Link>
  );
}

// "Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older".
// Chats arrive newest first, so each group keeps that order.
function groupByDate(chats: ChatSummary[]): [string, ChatSummary[]][] {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const day = 24 * 60 * 60 * 1000;
  const labelFor = (createdAt: string) => {
    const t = new Date(createdAt).getTime();
    if (t >= today) return "Today";
    if (t >= today - day) return "Yesterday";
    if (t >= today - 7 * day) return "Previous 7 days";
    if (t >= today - 30 * day) return "Previous 30 days";
    return "Older";
  };
  const groups = new Map<string, ChatSummary[]>();
  for (const chat of chats) {
    const label = labelFor(chat.createdAt);
    groups.set(label, [...(groups.get(label) ?? []), chat]);
  }
  return [...groups];
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};
const PlusIcon = () => (
  <svg {...iconProps}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
const FileIcon = () => (
  <svg {...iconProps}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13h6M9 17h6" />
  </svg>
);
const MenuIcon = () => (
  <svg {...iconProps} width={22} height={22}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);
const CloseIcon = () => (
  <svg {...iconProps}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
const LogOutIcon = () => (
  <svg {...iconProps}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
  </svg>
);

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import {
  IconArchive, IconBook2, IconCards, IconChartBar, IconDatabase, IconDevices, IconFolder, IconListDetails, IconPalette, IconSearch, IconServer,
  IconSettings, IconSparkles, IconTarget, IconTrash, IconUser, IconUsers, IconGauge, type Icon,
} from "@tabler/icons-react";
import { searchScore, searchTokens, type AnkiDeck, type SearchResult } from "@halolesson/shared";
import { api } from "$lib/api";
import { tzOffset, useAnkiStatus } from "$lib/anki";
import { useAuth } from "$lib/auth";
import { iconFor } from "$lib/subjectIcons";

// The search bar: Ctrl/Cmd+K from anywhere, or the Search button. It finds the
// user's own skills, units, subjects, trackers and folders (the server's
// /api/search), plus app pages and Anki decks (matched here).

type RowKind = "page" | "folder" | "subject" | "tracker" | "unit" | "skill" | "deck";

interface Row {
  key: string;
  kind: RowKind;
  title: string;
  subtitle: string;
  href: string;
  Icon: Icon;
  archived?: boolean;
  score: number;
}

const KIND_LABEL: Record<RowKind, string> = { page: "Page", folder: "Folder", subject: "Subject", tracker: "Tracker", unit: "Unit", skill: "Skill", deck: "Deck" };
const KIND_ICON: Record<RowKind, Icon> = { page: IconSettings, folder: IconFolder, subject: IconBook2, tracker: IconGauge, unit: IconListDetails, skill: IconTarget, deck: IconCards };

interface Page {
  title: string;
  href: string;
  Icon: Icon;
  // Other words that should find it.
  keywords: string[];
  admin?: boolean;
  anki?: boolean;
}

const PAGES: Page[] = [
  { title: "Learn", href: "/", Icon: IconBook2, keywords: ["home", "subjects", "library", "orbit", "folders"] },
  { title: "Flashcards", href: "/flashcards", Icon: IconCards, keywords: ["anki", "decks", "cards", "review"], anki: true },
  { title: "Statistics", href: "/stats", Icon: IconChartBar, keywords: ["stats", "progress", "streak", "charts", "accuracy"] },
  { title: "Connect agent", href: "/agent", Icon: IconSparkles, keywords: ["ai", "token", "mcp", "claude", "prompt"] },
  { title: "Archive", href: "/archive", Icon: IconArchive, keywords: ["archived", "hidden"] },
  { title: "Trash", href: "/trash", Icon: IconTrash, keywords: ["deleted", "bin", "restore"] },
  { title: "Account", href: "/account", Icon: IconUser, keywords: ["profile", "username", "password", "avatar"] },
  { title: "Settings", href: "/settings", Icon: IconSettings, keywords: ["preferences", "account", "username", "password", "email"] },
  { title: "Appearance", href: "/settings/appearance", Icon: IconPalette, keywords: ["theme", "dark mode", "light", "accent", "color", "settings"] },
  { title: "Anki settings", href: "/settings/anki", Icon: IconCards, keywords: ["link", "sync", "review keys", "shortcuts", "keybinds", "settings"] },
  { title: "Sessions", href: "/settings/sessions", Icon: IconDevices, keywords: ["devices", "logout", "sign out", "settings"] },
  { title: "Import & export", href: "/settings/data", Icon: IconDatabase, keywords: ["backup", "download", "upload", "data", "halolesson file", "settings"] },
  { title: "Users", href: "/settings/users", Icon: IconUsers, keywords: ["admin", "accounts", "settings"], admin: true },
  { title: "Server", href: "/settings/server", Icon: IconServer, keywords: ["admin", "signup", "registration", "settings"], admin: true },
];

const RECENT_KEY = "halolesson:search-recent";
const MAX_RECENT = 6;

interface Recent {
  kind: RowKind;
  title: string;
  subtitle: string;
  href: string;
}

function loadRecent(): Recent[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    return Array.isArray(raw)
      ? raw.filter((item): item is Recent => Boolean(item) && typeof item.title === "string" && typeof item.href === "string" && item.kind in KIND_LABEL).slice(0, MAX_RECENT)
      : [];
  } catch {
    return [];
  }
}

function remember(row: Row) {
  try {
    const entry: Recent = { kind: row.kind, title: row.title, subtitle: row.subtitle, href: row.href };
    const next = [entry, ...loadRecent().filter((item) => item.href !== entry.href)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
}

function resultRow(result: SearchResult): Row {
  const kind: RowKind = result.kind;
  const href = result.kind === "folder"
    ? (result.archived ? "/archive" : `/?open=${result.folderIds.join(",")}`)
    : result.kind === "skill"
      ? `/subjects/${result.subjectId}?skill=${result.id}`
      : `/subjects/${result.subjectId}`;
  return {
    key: `${result.kind}:${result.id}`,
    kind,
    title: result.title,
    subtitle: result.path.join(" › "),
    href,
    Icon: result.subjectName ? iconFor({ icon: result.icon, name: result.subjectName }) : KIND_ICON.folder,
    archived: result.archived,
    score: result.score,
  };
}

export default function SearchPalette({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const navigate = useNavigate();
  const { user } = useAuth();
  const anki = useAnkiStatus();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SearchResult[]>([]);
  // The text the server last answered for, so "nothing matches" never flashes while a search is on its way.
  const [answered, setAnswered] = useState("");
  const [decks, setDecks] = useState<AnkiDeck[]>([]);
  const [active, setActive] = useState(0);
  const [recent] = useState(loadRecent);
  const ankiReady = Boolean(anki?.linked && anki.ready);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  // Deck names are matched here; the server only knows the library.
  useEffect(() => {
    if (!ankiReady) return;
    let current = true;
    api<AnkiDeck[]>(`/api/anki/decks?tzOffset=${tzOffset()}`).then((list) => { if (current) setDecks(list.filter(deck=>!deck.virtual&&!deck.filtered)); }).catch(() => {});
    return () => { current = false; };
  }, [ankiReady]);

  // The library lookup follows typing after a short pause; an older answer never overwrites a newer one.
  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setFound([]);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      api<SearchResult[]>(`/api/search?q=${encodeURIComponent(text)}`)
        .then((list) => { if (current) { setFound(list); setAnswered(text); } })
        .catch(() => { if (current) { setFound([]); setAnswered(text); } });
    }, 100);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);

  const rows = useMemo<Row[]>(() => {
    const tokens = searchTokens(query);
    const pages = PAGES.filter((page) => (!page.admin || user?.isAdmin) && (!page.anki || anki?.linked));
    if (!tokens.length) {
      const recents = recent.map((item): Row => ({ key: `recent:${item.href}`, kind: item.kind, title: item.title, subtitle: item.subtitle, href: item.href, Icon: KIND_ICON[item.kind], score: 0 }));
      const recentHrefs = new Set(recent.map((item) => item.href));
      return [...recents, ...pages.filter((page) => !recentHrefs.has(page.href)).map((page): Row => ({ key: `page:${page.href}`, kind: "page", title: page.title, subtitle: "", href: page.href, Icon: page.Icon, score: 0 }))];
    }
    const pageRows = pages.flatMap((page): Row[] => {
      const score = searchScore(tokens, page.title, page.keywords);
      return score ? [{ key: `page:${page.href}`, kind: "page", title: page.title, subtitle: "", href: page.href, Icon: page.Icon, score }] : [];
    });
    const deckRows = decks.flatMap((deck): Row[] => {
      const parts = deck.name.split("::");
      const score = searchScore(tokens, parts.at(-1) ?? deck.name, parts.slice(0, -1));
      return score ? [{ key: `deck:${deck.id}`, kind: "deck", title: parts.at(-1) ?? deck.name, subtitle: parts.slice(0, -1).join(" › "), href: `/flashcards/${deck.id}`, Icon: IconCards, score }] : [];
    });
    // Stable sort: at equal scores the library's own order (subjects before skills...) stays.
    return [...found.map(resultRow), ...deckRows, ...pageRows].sort((a, b) => b.score - a.score);
  }, [query, found, decks, recent, user?.isAdmin, anki?.linked]);

  useEffect(() => setActive(0), [rows]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active, rows]);

  function open(row: Row | undefined) {
    if (!row) return;
    remember(row);
    onClose();
    navigate(row.href);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || (event.ctrlKey && event.key === "n")) {
      event.preventDefault();
      setActive((index) => (rows.length ? (index + 1) % rows.length : 0));
    } else if (event.key === "ArrowUp" || (event.ctrlKey && event.key === "p")) {
      event.preventDefault();
      setActive((index) => (rows.length ? (index - 1 + rows.length) % rows.length : 0));
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      open(rows[active]);
    }
  }

  const searching = query.trim().length > 0;
  const heading = searching ? "Results" : recent.length ? "Recent and pages" : "Pages";

  return (
    <dialog
      ref={dialogRef}
      className="search-dialog"
      aria-label="Search"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === dialogRef.current) onClose(); }}
    >
      <div className="search-card">
        <div className="flex items-center gap-3 border-b-2 border-swan px-5 py-4">
          <IconSearch size={22} className="shrink-0 text-wolf" aria-hidden="true" />
          <input
            className="min-w-0 flex-1 bg-transparent text-lg font-bold text-ink outline-none placeholder:text-hare"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search skills, subjects, pages…"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-results"
            aria-activedescendant={rows[active] ? `search-row-${active}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            maxLength={100}
            autoFocus
          />
          <kbd className="hidden rounded-md border-2 border-b-4 border-swan px-1.5 py-0.5 text-xs font-black text-wolf sm:block">Esc</kbd>
        </div>
        <div className="max-h-[min(55dvh,26rem)] overflow-y-auto p-2">
          {rows.length > 0 && <p className="px-3 pb-1 pt-2 text-xs font-black uppercase tracking-wider text-hare">{heading}</p>}
          <ul ref={listRef} id="search-results" role="listbox" aria-label={heading}>
            {rows.map((row, index) => (
              <li
                key={row.key}
                id={`search-row-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseMove={() => { if (index !== active) setActive(index); }}
                onClick={() => open(row)}
                className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 ${index === active ? "bg-secondary-pale" : ""}`}
              >
                <span className={`grid size-9 shrink-0 place-items-center rounded-lg ${index === active ? "bg-surface text-secondary" : "bg-eel text-wolf"}`} aria-hidden="true"><row.Icon size={20} /></span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-extrabold ${index === active ? "text-secondary" : "text-ink"}`}>{row.title}</span>
                  {row.subtitle && <span className="block truncate text-xs font-semibold text-wolf">{row.subtitle}</span>}
                </span>
                {row.archived && <span className="shrink-0 rounded-md bg-eel px-1.5 py-0.5 text-[11px] font-black uppercase text-wolf">Archived</span>}
                <span className="shrink-0 text-xs font-bold text-hare">{KIND_LABEL[row.kind]}</span>
              </li>
            ))}
          </ul>
          {searching && rows.length === 0 && answered === query.trim() && <p className="px-3 py-8 text-center text-sm font-bold text-wolf">Nothing matches “{query.trim()}”.</p>}
        </div>
        <p className="sr-only" role="status">{searching ? `${rows.length} result${rows.length === 1 ? "" : "s"}` : ""}</p>
        <div className="hidden items-center gap-4 border-t-2 border-swan px-5 py-2.5 text-xs font-bold text-hare sm:flex">
          <span><kbd className="font-black">↑↓</kbd> to move</span>
          <span><kbd className="font-black">↵</kbd> to open</span>
          <span><kbd className="font-black">Esc</kbd> to close</span>
        </div>
      </div>
    </dialog>
  );
}

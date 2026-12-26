import { useEffect, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { IconCards, IconFolderPlus, IconSearch, IconPlus } from "@tabler/icons-react";
import type { AnkiDeck, AnkiStatus } from "@halolesson/shared";
import { getDecks, refreshAnki, blocked } from "$lib/anki";
import { useAuth } from "$lib/auth";
import { useAnkiEvents } from "$lib/events";
import ActionMenu from "../ActionMenu";
import Button from "../Button";
import DeckCounts, { DeckColumns, due } from "./DeckCounts";
import DeckRow from "./DeckRow";
import SyncStatus, { SyncWarning } from "./SyncStatus";
import AnkiEmptyState from "./AnkiEmptyState";
import NoteDialog from "./NoteDialog";
import DeckDialog from "./DeckDialog";
import Browse from "./Browse";

export default function DeckTree({ status }: { status: AnkiStatus }) {
  const [decks, setDecks] = useState<AnkiDeck[]>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [query, setQuery] = useState("");
  const [browse, setBrowse] = useState(false);
  const [modal, setModal] = useState<{ deck: string; create: boolean; noteId?: number }>();
  const navigate = useNavigate();
  const key = "halolesson:anki:tree:" + useAuth().user?.id;
  const [folded, setFolded] = useState<Record<number, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) || "{}") ?? {};
    } catch {
      return {};
    }
  });
  const refresh = () => setVersion((n) => n + 1);
  useAnkiEvents(() => {
    refresh();
    void refreshAnki();
  });

  useEffect(() => {
    let live = true;
    getDecks()
      .then((rows) => {
        if (live) {
          setDecks(rows);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [version, status.syncedAt, status.downloadedAt]);
  const list = decks ?? [],
    available = list.filter((d) => !d.filtered && !d.virtual);
  const roots = list.filter((d) => !d.depth);
  const totals = roots.reduce(
    (a, d) => ({ newCount: a.newCount + d.newCount, learnCount: a.learnCount + d.learnCount, reviewCount: a.reviewCount + d.reviewCount }),
    { newCount: 0, learnCount: 0, reviewCount: 0 },
  );
  const q = query.trim().toLowerCase();
  const byId = new Map(list.map((d) => [d.id, d]));
  const included = new Set<number>();
  if (q)
    for (const d of list)
      if (d.name.toLowerCase().includes(q)) {
        let p: AnkiDeck | undefined = d;
        while (p && !included.has(p.id)) {
          included.add(p.id);
          p = p.parentId === null ? undefined : byId.get(p.parentId);
        }
      }
  const open = (d: AnkiDeck) => !!q || !(folded[d.id] ?? d.collapsed);
  const rows: AnkiDeck[] = [];
  const visible = new Set<number>();
  for (const d of list) {
    if (q && !included.has(d.id)) continue;
    if (d.parentId !== null && !visible.has(d.parentId)) continue;
    rows.push(d);
    if (open(d)) visible.add(d.id);
  }
  function fold(rows: AnkiDeck[], value: boolean) {
    if (q) return;
    const next = { ...folded };
    for (const row of rows) if (row.hasChildren && !row.virtual) next[row.id] = value;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    for (const row of rows) if (row.virtual) next[row.id] = value;
    setFolded(next);
  }
  const expand = list.some((d) => d.hasChildren && !open(d));
  function row(d: AnkiDeck) {
    const toggle = () => fold([d], open(d));
    const study = () => {
      if (!d.virtual && !d.filtered) navigate("/flashcards/" + d.id);
    };
    function keydown(e: KeyboardEvent<HTMLDivElement>) {
      if (e.target !== e.currentTarget) return;
      const el = e.currentTarget;
      const rows = Array.from(el.closest("[role=tree]")!.querySelectorAll<HTMLElement>("[role=treeitem]"));
      const i = rows.indexOf(el);
      switch (e.key) {
        case "ArrowUp":
          rows[i - 1]?.focus();
          break;
        case "ArrowDown":
          rows[i + 1]?.focus();
          break;
        case "ArrowRight":
          if (d.hasChildren && !open(d)) toggle();
          else if (rows[i + 1]?.dataset.parent === String(d.id)) rows[i + 1].focus();
          break;
        case "ArrowLeft":
          if (d.hasChildren && open(d) && !q) toggle();
          else rows.find((r) => r.dataset.deck === String(d.parentId))?.focus();
          break;
        case "Enter":
          study();
          break;
        default:
          return;
      }
      e.preventDefault();
    }
    return (
      <div
        key={d.id}
        role="treeitem"
        aria-level={d.depth + 1}
        aria-expanded={d.hasChildren ? open(d) : undefined}
        data-deck={d.id}
        data-parent={d.parentId}
        tabIndex={0}
        onKeyDown={keydown}
        className="border-t border-swan/60 focus-visible:-outline-offset-2 focus-visible:outline-secondary"
      >
        <DeckRow deck={d} open={open(d)} toggle={toggle} study={study} add={(create) => setModal({ create, deck: d.name })} />
      </div>
    );
  }
  return (
    <>
      <SyncWarning status={status} />
      <SyncStatus status={status} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <strong className="text-lg font-black">{due(totals)} due today</strong>
          <DeckCounts counts={totals} labels />
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setBrowse(!browse)}>
            {browse ? "Decks" : "Browse"}
          </Button>
          <ActionMenu
            label="Add"
            trigger={
              <>
                <IconPlus size={19} /> Add
              </>
            }
          >
            {(close) => (
              <>
                <button
                  role="menuitem"
                  disabled={!available.length || blocked(status)}
                  className="add-menu-item font-black disabled:opacity-40"
                  onClick={() => {
                    close();
                    setModal({ deck: available[0].name, create: false });
                  }}
                >
                  <IconCards className="text-secondary" />
                  Add card
                </button>
                <button
                  role="menuitem"
                  disabled={blocked(status)}
                  className="add-menu-item font-black"
                  onClick={() => {
                    close();
                    setModal({ deck: "", create: true });
                  }}
                >
                  <IconFolderPlus className="text-accent-deep" />
                  New deck
                </button>
              </>
            )}
          </ActionMenu>
        </div>
      </div>
      {error && (
        <p role="alert" className="notice-error">
          {error}{" "}
          <button className="underline" onClick={refresh}>
            Retry
          </button>
        </p>
      )}
      {browse ? (
        <Browse decks={available} version={version} refresh={refresh} edit={(noteId, deck) => setModal({ deck, noteId, create: false })} />
      ) : !decks ? (
        !error && <div className="h-52 animate-pulse rounded-2xl bg-eel" />
      ) : !list.length ? (
        <AnkiEmptyState status={status} />
      ) : (
        <>
          <div className="flex items-center gap-4">
            <label className="relative flex-1">
              <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-wolf" size={20} />
              <input
                aria-label="Search decks"
                type="search"
                className="form-input mt-0 pl-10"
                placeholder="Search decks"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            {!q && list.some((d) => d.hasChildren) && (
              <button className="text-sm font-black text-accent-deep" onClick={() => fold(list, !expand)}>
                {expand ? "Expand" : "Collapse"} all
              </button>
            )}
          </div>
          {rows.length ? (
            <div className="rounded-2xl border-2 border-swan bg-surface shadow-[0_3px_0_var(--color-swan)] [--indent:12px] sm:[--indent:20px]">
              <div aria-hidden className="flex h-9 items-center rounded-t-xl bg-eel/60 pl-4 pr-10 text-xs font-black text-wolf">
                <span className="flex-1">Deck</span>
                <DeckColumns />
              </div>
              <div role="tree" aria-label="Anki decks">
                {rows.map(row)}
              </div>
            </div>
          ) : (
            <p className="text-center font-bold text-wolf">No matching decks</p>
          )}
        </>
      )}
      {modal &&
        (modal.create ? (
          <DeckDialog decks={available} parent={modal.deck} close={() => setModal(undefined)} saved={refresh} />
        ) : (
          <NoteDialog noteId={modal.noteId} deck={modal.deck} decks={available} saved={refresh} close={() => setModal(undefined)} />
        ))}
    </>
  );
}

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Link, useNavigate } from "react-router";
import { IconCheck, IconMinus, IconPlus, IconStarFilled } from "@tabler/icons-react";
import type { ItemKind, Library, Subject } from "@halolesson/shared";
import { entryParent, libraryApi, type Entry } from "$lib/library";
import { gapIndex, movedAll, swapMoves } from "$lib/libraryMoves";
import { folderIconFor, iconFor } from "$lib/subjectIcons";
import { OrbitStage, activeEntries, layoutOrbit, nodeKey, nodeRadius, nodeStyle, openChainTo, toggleIn, useLeavingNodes, type Placed } from "./OrbitView";
import { OrbitFace, folderColors, folderMeta, subjectColors, subjectMeta, subjectRing } from "./SubjectNode";

// Anything carrying data-drop="archive" | "trash" | "folder:<id>" | "folder:"
// (the top level) accepts a dragged item, wherever it is on the page: folder
// circles and empty-folder markers here, and the sidebar's Archive and Trash.
// "swap": dropped on another subject, the two trade places. "gap": dropped
// between two circles, it goes in between (before/after are the neighbours'
// ids, x/y where the marker shows).
export type DropTarget =
  | { kind: "archive" }
  | { kind: "trash" }
  | { kind: "folder"; id: string | null }
  | { kind: "swap"; node: Placed }
  | { kind: "gap"; parentId: string | null; before: string | null; after: string | null; x: number; y: number };

const DRAG_THRESHOLD = 6;
// How close (stage percent) the pointer must be to a gap between circles to take it.
const GAP_REACH = 13;
// How far from a circle's center (as a share of its radius) still counts as dropping on it.
const SWAP_REACH = 0.9;

function parseDrop(value: string | undefined): DropTarget | null {
  if (value === "archive" || value === "trash") return { kind: value };
  if (value?.startsWith("folder:")) return { kind: "folder", id: value.slice(7) || null };
  return null;
}

interface Drag {
  entry: Entry;
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  // Pointer position in stage percent, for the circle that follows it.
  x: number;
  y: number;
  target: DropTarget | null;
  hovered: Element | null;
}

// The gaps of one row of circles (the ring, or one folder's fan): between each
// neighbouring pair, plus past both ends. The nearest one to the pointer within
// reach is where a dropped circle would go.
function nearestGap(nodes: Placed[], dragged: Entry, x: number, y: number, inside: (parentId: string | null) => boolean): DropTarget | null {
  let row: Placed[] = [];
  let best = Infinity;
  for (const node of nodes) {
    const distance = Math.hypot(node.x - x, node.y - y);
    if (distance < best) { best = distance; row = nodes.filter((other) => other.parentId === node.parentId); }
  }
  const parentId = row[0]?.parentId ?? null;
  if (!row.length || inside(parentId)) return null;
  const ring = parentId === null;
  const at = (index: number) => row[(index + row.length) % row.length]!;
  // Gap i sits between row[i - 1] and row[i]; i = row.length is past the end.
  const spots: Array<{ i: number; x: number; y: number }> = [];
  for (let i = ring ? 1 : 0; i <= row.length; i += 1) {
    if (ring && row.length < 2) break;
    if (ring && i === row.length) { spots.push({ i, x: (at(i - 1).x + at(i).x) / 2, y: (at(i - 1).y + at(i).y) / 2 }); continue; }
    if (i > 0 && i < row.length) { spots.push({ i, x: (row[i - 1]!.x + row[i]!.x) / 2, y: (row[i - 1]!.y + row[i]!.y) / 2 }); continue; }
    // Past an end of a fan: half a step further along, or beside a lone circle.
    const end = i === 0 ? row[0]! : row[row.length - 1]!;
    const next = row.length > 1 ? (i === 0 ? row[1]! : row[row.length - 2]!) : null;
    const turn = ((end.angle + (i === 0 ? -90 : 90)) * Math.PI) / 180;
    spots.push(next ? { i, x: end.x + (end.x - next.x) / 2, y: end.y + (end.y - next.y) / 2 } : { i, x: end.x + Math.cos(turn) * 10, y: end.y + Math.sin(turn) * 10 });
  }
  const spot = spots.filter((candidate) => Math.hypot(candidate.x - x, candidate.y - y) <= GAP_REACH).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
  if (!spot) return null;
  // The dragged circle itself isn't a neighbour: skip past it for the ids.
  const ids = row.map((node) => node.entry!.item.id);
  const before = ids.slice(spot.i).find((id) => id !== dragged.item.id) ?? null;
  const after = ids.slice(0, spot.i).reverse().find((id) => id !== dragged.item.id) ?? null;
  return { kind: "gap", parentId, before, after, x: spot.x, y: spot.y };
}

interface Props {
  library: Library;
  // Chain of open folders, outermost first.
  open: string[];
  onOpenChange: (open: string[]) => void;
  editing: boolean;
  center: ReactNode;
  decorations?: ReactNode;
  onEdit: (entry: Entry) => void;
  // Edit mode's level pill on a subject or tracker.
  onRate: (subject: Subject) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}

// The main-page orbit. Outside Edit mode a subject opens its path and a folder
// opens in place, its contents branching out on dashed lines. In Edit mode the
// circles wiggle: click one to customize it, drag one onto another subject to
// swap with it, between two to go in between, onto a folder to move it in, or
// onto Archive/Trash to put it away; folders open with their +/- button.
// Both modes are this one component so toggling Edit never rebuilds the orbit.
export default function LibraryOrbit({ library, open, onOpenChange, editing, center, decorations, onEdit, onRate, onChanged, onError }: Props) {
  const navigate = useNavigate();
  const worldRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  // Optimistic result of the last drop, kept until the refetched library arrives.
  const [pending, setPending] = useState<Library | null>(null);
  useEffect(() => setPending(null), [library]);

  const shown = pending ?? library;
  // Circles stay put while dragging (shifting them would slide folders away
  // from the pointer); the circle whose slot would be taken is highlighted.
  const { placed, opened } = useMemo(() => layoutOrbit(shown, open), [shown, open]);
  const drawn = useLeavingNodes(placed);
  const swapId = drag?.moved && drag.target?.kind === "swap" ? drag.target.node.entry?.item.id : null;
  const gap = drag?.moved && drag.target?.kind === "gap" ? drag.target : null;
  // Window listeners outlive the render that added them, so they read this.
  const latest = useRef({ placed, drop });
  latest.current = { placed, drop };

  function locate(entry: Entry, clientX: number, clientY: number): Pick<Drag, "x" | "y" | "target" | "hovered"> {
    const rect = worldRef.current!.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 100;
    const y = ((clientY - rect.top) / rect.height) * 100;
    const hovered = document.elementFromPoint(clientX, clientY)?.closest("[data-drop]") ?? null;
    const dropped = parseDrop(hovered?.getAttribute("data-drop") ?? undefined);
    if (dropped) return { x, y, target: dropped, hovered };
    // A folder can't go inside itself, so nothing in it is a target either.
    const inside = (parentId: string | null) => entry.kind === "folder" && parentId !== null && openChainTo(library, parentId).includes(entry.item.id);
    const nodes = latest.current.placed.filter((node) => node.entry);
    // On another subject (not a folder: those took the drop above): swap.
    const over = nodes.find((node) => node.entry!.kind !== "folder" && node.entry!.item.id !== entry.item.id && Math.hypot(node.x - x, node.y - y) <= nodeRadius(node) * SWAP_REACH);
    if (over) return { x, y, target: inside(over.parentId) ? null : { kind: "swap", node: over }, hovered: null };
    // Otherwise between the two circles whose gap is nearest.
    return { x, y, target: nearestGap(nodes, entry, x, y, inside), hovered: null };
  }

  function start(event: ReactPointerEvent, entry: Entry) {
    if (event.button !== 0 || dragRef.current) return;
    dragRef.current = { entry, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, x: 0, y: 0, target: null, hovered: null };

    const move = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      if (!current.moved && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < DRAG_THRESHOLD) return;
      if (!current.moved) document.body.classList.add("library-dragging");
      const next = { ...current, moved: true, ...locate(current.entry, event.clientX, event.clientY) };
      if (next.hovered !== current.hovered) {
        current.hovered?.classList.remove("drop-hover");
        next.hovered?.classList.add("drop-hover");
      }
      dragRef.current = next;
      setDrag(next);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", stop);
      document.body.classList.remove("library-dragging");
      const current = dragRef.current;
      current?.hovered?.classList.remove("drop-hover");
      dragRef.current = null;
      setDrag(null);
      return current;
    };
    const end = (event: PointerEvent) => {
      if (dragRef.current?.pointerId !== event.pointerId) return;
      const current = stop();
      if (!current?.moved) return;
      // The click that follows a drag must not open the editor.
      suppressClick.current = true;
      setTimeout(() => { suppressClick.current = false; }, 0);
      if (current.target) void latest.current.drop(current.entry, current.target);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", stop);
  }

  function openSubject(event: MouseEvent<HTMLAnchorElement>, to: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reducedMotion) return;
    event.preventDefault();
    document.startViewTransition(() => flushSync(() => navigate(to)));
  }

  async function drop(entry: Entry, target: DropTarget) {
    const { kind, item } = entry;
    let action: () => Promise<unknown>;
    if (target.kind === "swap" || target.kind === "gap") {
      const moves = target.kind === "swap"
        ? swapMoves(shown, entry, { kind: target.node.entry!.kind, item: target.node.entry!.item } as Entry)
        : [{ kind, id: item.id, parentId: target.parentId, index: gapIndex(shown, item.id, target.parentId, target.before, target.after) }];
      setPending(movedAll(shown, moves));
      action = async () => { for (const move of moves) await libraryApi.move(move.kind, move.id, move.parentId, move.index); };
    } else if (target.kind === "folder") {
      if (target.id === entryParent(entry) || target.id === item.id) return;
      setPending(movedAll(shown, [{ kind, id: item.id, parentId: target.id }]));
      action = () => libraryApi.move(kind, item.id, target.id);
    } else {
      setPending({ ...shown, folders: shown.folders.filter((folder) => folder.id !== item.id), subjects: shown.subjects.filter((subject) => subject.id !== item.id) });
      action = target.kind === "archive" ? () => libraryApi.archive(kind, item.id, true) : () => libraryApi.trash(kind, item.id);
    }
    try {
      await action();
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : "Something went wrong");
      setPending(null);
    }
    onChanged();
  }

  return (
    <OrbitStage placed={drawn} opened={opened} onOpenChange={onOpenChange} center={center} decorations={decorations} worldRef={worldRef} className={drag?.moved ? "orbit-is-dragging" : ""}>
      {drawn.map((node, index) => {
        const key = nodeKey(node);
        const entry = node.entry;
        if (!entry) return <div key={key} className={`orbit-empty ${node.leaving ? "orbit-leaving" : ""}`} style={nodeStyle(node, index)} data-drop={`folder:${node.parentId}`}>Empty folder</div>;
        const dragged = drag?.moved && drag.entry.item.id === entry.item.id;
        const isFolder = entry.kind === "folder";
        const expanded = isFolder && opened.includes(entry.item.id);
        const { color, dark } = isFolder ? folderColors(entry.item) : subjectColors(entry.item);
        const ring = isFolder ? null : subjectRing(entry.item);
        const style = { ...nodeStyle(node, index), "--level": color, "--level-dark": dark, ...(dragged ? { left: `${drag.x}%`, top: `${drag.y}%` } : {}) } as CSSProperties;
        const count = isFolder ? activeEntries(shown, entry.item.id).length : 0;
        const meta = isFolder ? folderMeta(count) : subjectMeta(entry.item);
        const face = (
          <OrbitFace
            Symbol={isFolder ? folderIconFor(entry.item) : iconFor(entry.item)}
            label={entry.item.name}
            meta={meta}
            drop={editing && isFolder && !dragged ? `folder:${entry.item.id}` : undefined}
            ring={ring ?? undefined}
          />
        );
        const toggle = () => onOpenChange(toggleIn(opened, entry.item.id));
        return (
          <div
            key={key}
            className={`subject-node-position ${editing ? "orbit-editable" : ""} ${node.depth ? "orbit-child" : ""} ${node.leaving ? "orbit-leaving" : ""} ${expanded ? "orbit-open" : ""} ${dragged ? "orbit-dragged" : ""} ${swapId === entry.item.id && !dragged ? "orbit-slot-target" : ""}`}
            style={style}
            onPointerDown={editing ? (event) => start(event, entry) : undefined}
          >
            {editing ? (
              <button
                type="button"
                className="level subject-node group"
                aria-label={`Customize ${isFolder ? "folder " : ""}${entry.item.name}`}
                onClick={() => { if (!suppressClick.current) onEdit(entry); }}
              >
                {face}
              </button>
            ) : isFolder ? (
              <button type="button" className="level subject-node group" aria-label={`${expanded ? "Close" : "Open"} folder ${entry.item.name}, ${count} items`} aria-expanded={expanded} onClick={toggle}>
                {face}
              </button>
            ) : (
              <Link to={`/subjects/${entry.item.id}`} onClick={(event) => openSubject(event, `/subjects/${entry.item.id}`)} className="level subject-node group" aria-label={`Open ${entry.item.name}, ${meta}`}>
                {face}
              </Link>
            )}
            {editing && !isFolder && !dragged && (
              <button
                type="button"
                className={`orbit-level ${entry.item.level === null ? "orbit-level-unrated" : ""}`}
                aria-label={`Level of ${entry.item.name}: ${entry.item.level ?? "not rated"}. Change it`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onRate(entry.item)}
              >
                <IconStarFilled size={12} aria-hidden="true" />{entry.item.level === null ? "Rate" : `Lv ${entry.item.level}`}
              </button>
            )}
            {editing && !isFolder && entry.item.type === "subject" && !dragged && (
              <span className="orbit-status" aria-label={`${entry.item.completedCount} of ${entry.item.skillCount} skills done`}>
                <IconCheck size={12} stroke={3.5} aria-hidden="true" />{entry.item.completedCount}/{entry.item.skillCount}
              </span>
            )}
            {editing && isFolder && !dragged && (
              <button
                type="button"
                className="orbit-expand"
                aria-label={`${expanded ? "Close" : "Open"} folder ${entry.item.name}`}
                aria-expanded={expanded}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={toggle}
              >
                {expanded ? <IconMinus size={16} stroke={3} /> : <IconPlus size={16} stroke={3} />}
              </button>
            )}
          </div>
        );
      })}
      {gap && <div className="orbit-gap" style={{ left: `${gap.x}%`, top: `${gap.y}%` }} aria-hidden="true" />}
    </OrbitStage>
  );
}

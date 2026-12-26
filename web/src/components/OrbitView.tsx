import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { libraryStates, type Library } from "@halolesson/shared";
import { entriesIn, type Entry } from "$lib/library";

// Stage coordinates are percent of the (square) stage. Ring nodes sit on
// --orbit-r (at least 40%); an open folder fans its contents out away from the center.
const RING_R = 40;
const RING_NODE_R = 10;
const CHILD_NODE_R = 8;
const FAN_STEP = 36;
const FAN_MAX = 240;
const GAP = 3;
const FAN_GAP = 2 * CHILD_NODE_R + GAP;

export interface Placed {
  entry: Entry | null; // null: the "empty folder" marker
  parentId: string | null;
  x: number;
  y: number;
  angle: number; // outward direction, degrees
  depth: number; // 0 = ring
  from?: { x: number; y: number };
  // Just closed: still drawn for a moment, folding back into its folder.
  leaving?: boolean;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

// Keep each fan's preferred arc where possible. If another branch occupies
// a slot, slide it outward along the parent's heading. Project each obstacle
// onto that line to skip blocked intervals without moving earlier circles.
function clearSlot(node: Placed, parent: Placed, placed: Placed[]) {
  const dx = Math.cos(rad(parent.angle));
  const dy = Math.sin(rad(parent.angle));
  const blocked: { start: number; end: number }[] = [];
  function avoid(x: number, y: number, radius: number) {
    const across = (x - node.x) * dy - (y - node.y) * dx;
    const clearance = radius + nodeRadius(node) + GAP;
    if (Math.abs(across) >= clearance) return;
    const along = (x - node.x) * dx + (y - node.y) * dy;
    const half = Math.sqrt(clearance ** 2 - across ** 2);
    if (along + half > 0) blocked.push({ start: along - half, end: along + half });
  }
  avoid(50, 50, 25);
  for (const other of placed) avoid(other.x, other.y, nodeRadius(other));
  let offset = 0;
  for (const { start, end } of blocked.sort((a, b) => a.start - b.start)) {
    if (start >= offset - 1e-8) break;
    offset = Math.max(offset, end);
  }
  node.x += offset * dx;
  node.y += offset * dy;
}

// Children spread on an arc centered on the folder's outward direction. Past
// FAN_MAX degrees the arc gets longer instead of the circles overlapping.
function fan(parent: Placed, parentId: string, children: Entry[]): Placed[] {
  const count = Math.max(children.length, 1);
  const spread = Math.min(FAN_STEP * (count - 1), FAN_MAX);
  const step = count > 1 ? spread / (count - 1) : 0;
  const distance = Math.max(parent.depth === 0 ? 32 : 27, step ? FAN_GAP / (2 * Math.sin(rad(step) / 2)) : 0);
  const list: (Entry | null)[] = children.length ? children : [null];
  return list.map((entry, index) => {
    const angle = parent.angle - spread / 2 + index * step;
    return { entry, parentId, angle, depth: parent.depth + 1, x: parent.x + Math.cos(rad(angle)) * distance, y: parent.y + Math.sin(rad(angle)) * distance, from: { x: parent.x, y: parent.y } };
  });
}

export const activeEntries = (library: Library, folderId: string | null) => {
  const states = libraryStates(library);
  return entriesIn(library, folderId).filter((entry) => states.get(entry.item.id) === "active");
};

// Where every circle goes: the top level on the ring, then every open folder
// (at any depth, any number at once) fanned out. `opened` is the part of
// `open` that is actually showing (a folder inside a closed one is hidden),
// in the order the folders were opened.
export function layoutOrbit(library: Library, open: string[]): { placed: Placed[]; opened: string[] } {
  const ring = activeEntries(library, null);
  // Adjacent ring centers must be at least one diameter plus the gap apart.
  const radius = ring.length < 2 ? RING_R : Math.max(RING_R, (2 * RING_NODE_R + GAP) / (2 * Math.sin(Math.PI / ring.length)));
  const placed: Placed[] = ring.map((entry, index) => {
    const angle = -90 + (index * 360) / ring.length;
    return { entry, parentId: null, angle, depth: 0, x: 50 + Math.cos(rad(angle)) * radius, y: 50 + Math.sin(rad(angle)) * radius };
  });
  const showing = new Set<string>();
  const fanOut = (level: Placed[]) => {
    for (const node of level) {
      if (node.entry?.kind !== "folder" || !open.includes(node.entry.item.id) || showing.has(node.entry.item.id)) continue;
      showing.add(node.entry.item.id);
      const children = fan(node, node.entry.item.id, activeEntries(library, node.entry.item.id));
      for (const child of children) {
        clearSlot(child, node, placed);
        placed.push(child);
      }
      fanOut(children);
    }
  };
  fanOut([...placed]);
  return { placed, opened: open.filter((id) => showing.has(id)) };
}

// Folder chain from the top level down to `folderId`, for opening it in place.
export function openChainTo(library: Library, folderId: string): string[] {
  const chain: string[] = [];
  for (let id: string | null = folderId, guard = 0; id && guard < 64; guard += 1) {
    chain.unshift(id);
    id = library.folders.find((folder) => folder.id === id)?.parentId ?? null;
  }
  return chain;
}

// Every folder that is not archived or trashed, for "Open all".
export function activeFolderIds(library: Library): string[] {
  const states = libraryStates(library);
  return library.folders.filter((folder) => states.get(folder.id) === "active").map((folder) => folder.id);
}

export const nodeRadius = (node: Placed) => (node.depth ? CHILD_NODE_R : RING_NODE_R);

// How long a closed folder's circles take to fold back in (see .orbit-leaving).
const LEAVE_MS = 260;

// `placed` plus the circles that just went away, flagged `leaving`, so closing
// a folder can animate. Only fanned-out circles leave this way; a ring circle
// that disappears (archived, trashed) just goes.
export function useLeavingNodes(placed: Placed[]): Placed[] {
  const [leaving, setLeaving] = useState<Placed[]>([]);
  const previous = useRef(placed);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useLayoutEffect(() => {
    const now = new Set(placed.map(nodeKey));
    const gone = previous.current.filter((node) => node.from && !now.has(nodeKey(node)));
    previous.current = placed;
    if (!gone.length) return;
    setLeaving((current) => [...current.filter((node) => !gone.some((other) => nodeKey(other) === nodeKey(node))), ...gone]);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setLeaving((current) => current.filter((node) => !gone.includes(node)));
    }, LEAVE_MS);
    timers.current.add(timer);
  }, [placed]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const now = new Set(placed.map(nodeKey));
  return [...placed, ...leaving.filter((node) => !now.has(nodeKey(node))).map((node) => ({ ...node, leaving: true }))];
}

export const nodeKey = (node: Placed) => `${node.depth}:${node.entry?.item.id ?? `empty:${node.parentId}`}`;

// Inline position for a circle, plus the branch-out animation for fanned ones.
export function nodeStyle(node: Placed, index: number): CSSProperties {
  return { left: `${node.x}%`, top: `${node.y}%`, ...(node.from ? { "--from-x": `${node.from.x}%`, "--from-y": `${node.from.y}%`, animationDelay: `${node.leaving ? 0 : (index % 8) * 30}ms` } : {}) } as CSSProperties;
}

interface StageProps {
  placed: Placed[];
  opened: string[];
  onOpenChange: (open: string[]) => void;
  center: ReactNode;
  decorations?: ReactNode;
  className?: string;
  worldRef?: Ref<HTMLDivElement>;
  children: ReactNode;
}

// The frame both orbits share: ring, center, dashed branches, and a world that
// slides (and shrinks if needed) to keep every open branch in view. Escape closes
// the folder opened last; clicking the background leaves folders as they are.
export function OrbitStage({ placed, opened, onOpenChange, center, decorations, className = "", worldRef, children }: StageProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // How wide the area around the stage is, in stage percent.
  const [size, setSize] = useState({ room: 100, stage: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const outer = outerRef.current?.clientWidth;
      const stage = stageRef.current?.clientWidth;
      if (outer && stage) setSize({ room: (outer / stage) * 100, stage });
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (outerRef.current) observer.observe(outerRef.current);
    if (stageRef.current) observer.observe(stageRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!opened.length) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !document.querySelector("dialog[open]")) onOpenChange(opened.slice(0, -1)); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  });

  // Fit the bounding box of every circle into the room around the stage.

  const box = placed.reduce(
    (all, node) => ({ left: Math.min(all.left, node.x - nodeRadius(node)), right: Math.max(all.right, node.x + nodeRadius(node)), top: Math.min(all.top, node.y - nodeRadius(node)), bottom: Math.max(all.bottom, node.y + nodeRadius(node)) }),
    { left: 0, right: 100, top: 0, bottom: 100 },
  );
  const scale = Math.min(1, (size.room - 6) / (box.right - box.left), 125 / (box.bottom - box.top));
  const shiftX = -((box.left + box.right) / 2 - 50) * scale;
  const shiftY = -((box.top + box.bottom) / 2 - 50) * scale;
  const first = placed[0];
  const ringRadius = first ? Math.hypot(first.x - 50, first.y - 50) : RING_R;
  const world = { "--orbit-r": `${ringRadius}%`, transform: `translate(${shiftX}%, ${shiftY}%) scale(${scale})` } as CSSProperties;
  // Branches taller than the stage push the page apart instead of covering it.
  const spill = Math.max(0, ((box.bottom - box.top) * scale) / 2 - 50) / 100 * size.stage;

  return (
    <div ref={outerRef} className="orbit-spill flex w-full justify-center" style={{ marginBlock: spill }}>
      <div ref={stageRef} className={`subject-orbit-stage ${className}`}>
        <div ref={worldRef} className="orbit-world" style={world}>
          <div className="subject-orbit-ring" aria-hidden="true" />
          {decorations}
          <svg className="orbit-branches" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {placed.map((node) => node.from && <line key={nodeKey(node)} className={node.leaving ? "orbit-leaving-line" : undefined} x1={node.from.x} y1={node.from.y} x2={node.x} y2={node.y} />)}
          </svg>
          <div className="subject-orbit-center">{center}</div>
          {children}
        </div>
      </div>
    </div>
  );
}

// Toggling a folder closes it, or opens it in place next to the others.
export function toggleIn(opened: string[], id: string): string[] {
  return opened.includes(id) ? opened.filter((item) => item !== id) : [...opened, id];
}

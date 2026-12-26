import { expect, test } from "bun:test";
import type { Folder } from "@halolesson/shared";
import { layoutOrbit, nodeRadius } from "../src/components/OrbitView";

function folder(id: string, position: number, parentId: string | null = null): Folder {
  return { id, parentId, position, name: id, icon: null, color: "#123456", archivedAt: null, deletedAt: null, createdAt: "", updatedAt: "" };
}

for (const counts of [[4, 5, 6], [6, 6, 6], Array(14).fill(6)]) {
  test(`expanded orbit keeps circles apart for ${counts.join(",")} children`, () => {
    const roots = counts.map((_, i) => folder(String(i), i));
    const folders = roots.flatMap((root, i) => [
      root, ...Array.from({ length: counts[i]! }, (_, j) => folder(`${i}-${j}`, j, root.id)),
    ]);
    const { placed } = layoutOrbit({ folders, subjects: [] }, roots.map(root => root.id));
    expect(placed).toHaveLength(folders.length);
    let gap = Infinity;
    for (const [i, a] of placed.entries()) {
      for (const b of placed.slice(i + 1)) {
        gap = Math.min(gap, Math.hypot(a.x - b.x, a.y - b.y) - nodeRadius(a) - nodeRadius(b));
      }
    }
    expect(gap).toBeGreaterThan(2.99);
  });
}

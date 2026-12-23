/**
 * Where hidden apps can be seen. Painting a whole window over would also cover
 * what lies in front of it, so only the parts that show are painted.
 */

export interface PixelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Windows come front to back. The boxes that come out do not overlap, and all lie inside the display. */
export function visibleParts(windows: ReadonlyArray<PixelBox & { hidden: boolean }>, display: PixelBox): PixelBox[] {
  const parts: PixelBox[] = [];
  const inFront: PixelBox[] = [];
  for (const window of windows) {
    const box = common(window, display);
    if (!box) continue;
    if (window.hidden) parts.push(...inFront.reduce((rest, front) => rest.flatMap((part) => cut(part, front)), [box]));
    inFront.push(box);
  }
  return parts;
}

/** What two boxes share, or null when that is nothing. */
function common(a: PixelBox, b: PixelBox): PixelBox | null {
  const box = {
    left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom),
  };
  return box.left < box.right && box.top < box.bottom ? box : null;
}

/** What is left of a box behind another one: a strip above, one below, and one on either side. */
function cut(box: PixelBox, front: PixelBox): PixelBox[] {
  const hole = common(box, front);
  if (!hole) return [box];
  return [
    { ...box, bottom: hole.top },
    { ...hole, left: box.left, right: hole.left },
    { ...hole, left: hole.right, right: box.right },
    { ...box, top: hole.bottom },
  ].filter(({ left, top, right, bottom }) => left < right && top < bottom);
}

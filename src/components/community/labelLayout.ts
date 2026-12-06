/**
 * Where each ground label goes, worked out in the camera's flat frame:
 * `across` runs left to right on screen, `along` runs from the back of the
 * scene toward the camera. Pure numbers, so it's testable without WebGL.
 */

export interface LayoutHouse {
  across: number;
  along: number;
  /** Half the footprint's diagonal. */
  reach: number;
  /** How far behind the house (away from the camera) it hides the ground. */
  hides: number;
}

export interface LayoutLabel {
  width: number;
  depth: number;
}

/** A label's centre in the same frame. */
export interface LabelSpot {
  across: number;
  along: number;
}

/** A label's footprint in the camera's flat frame. */
export interface LabelRect {
  a0: number;
  a1: number;
  t0: number;
  t1: number;
}

const overlaps = (p: LabelRect, q: LabelRect, pad: number) =>
  p.a0 < q.a1 + pad &&
  p.a1 > q.a0 - pad &&
  p.t0 < q.t1 + pad &&
  p.t1 > q.t0 - pad;

/**
 * Each label tries the ground in front of its house, then its right side,
 * then its left. A spot is taken if another label is there or a house
 * stands on it or hides it from the camera, or if `allowed` rules it out.
 * If every spot is taken, the label moves forward from the front spot until
 * it's clear of the others.
 *
 * `gap` is the space between a house and its label, `spacing` the space kept
 * between labels. `obstacles` are other things to keep clear of, like the
 * pylon; they get no label. `allowed` can rule out a spot, e.g. one that
 * isn't on land.
 */
export function layoutLabels(
  houses: LayoutHouse[],
  labels: LayoutLabel[],
  gap: number,
  spacing: number,
  obstacles: LayoutHouse[] = [],
  allowed: (rect: LabelRect) => boolean = () => true,
): LabelSpot[] {
  const houseRects: LabelRect[] = [...houses, ...obstacles].map((h) => ({
    a0: h.across - h.reach,
    a1: h.across + h.reach,
    t0: h.along - h.reach - h.hides,
    t1: h.along + h.reach,
  }));
  const taken: LabelRect[] = [];
  const spots: LabelSpot[] = new Array(houses.length);
  const isClear = (rect: LabelRect) =>
    allowed(rect) &&
    !houseRects.some((house) => overlaps(rect, house, 0)) &&
    !taken.some((other) => overlaps(rect, other, spacing));

  // Back to front, so a label further back gets first pick.
  const order = houses
    .map((_, i) => i)
    .sort((i, j) => houses[i].along - houses[j].along);

  for (const i of order) {
    const h = houses[i];
    const { width, depth } = labels[i];
    const front: LabelRect = {
      a0: h.across - width / 2,
      a1: h.across + width / 2,
      t0: h.along + h.reach + gap,
      t1: h.along + h.reach + gap + depth,
    };
    const side = (direction: 1 | -1): LabelRect => {
      const near = h.across + direction * (h.reach + gap);
      const far = near + direction * width;
      return {
        a0: Math.min(near, far),
        a1: Math.max(near, far),
        t0: h.along - depth / 2,
        t1: h.along + depth / 2,
      };
    };

    const blocked = (r: LabelRect) =>
      [...houseRects, ...taken].some((other) => overlaps(r, other, spacing));
    const candidates = [front, side(1), side(-1)];
    // Best: clear and allowed. Next: clear, even if not allowed (a house on
    // the coast has no inland spot). Last: push forward until clear.
    let rect = candidates.find(isClear) ?? candidates.find((c) => !blocked(c));
    if (!rect) {
      rect = { ...front };
      // Every step clears at least one obstacle, so this ends.
      const limit = (houseRects.length + houses.length) * 2;
      for (let step = 0; step < limit && blocked(rect); step++) {
        const blocker = [...houseRects, ...taken]
          .filter((other) => overlaps(rect!, other, spacing))
          .reduce((a, b) => (a.t1 > b.t1 ? a : b));
        rect = {
          ...rect,
          t0: blocker.t1 + spacing,
          t1: blocker.t1 + spacing + depth,
        };
      }
    }
    taken.push(rect);
    spots[i] = {
      across: (rect.a0 + rect.a1) / 2,
      along: (rect.t0 + rect.t1) / 2,
    };
  }
  return spots;
}

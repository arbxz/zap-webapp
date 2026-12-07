import { isInsidePolygon } from "./geo";

/**
 * Where the houses and the pylon stand, in scene x and z. Pure numbers, so
 * it's testable without WebGL.
 */

export interface Point {
  x: number;
  z: number;
}

/** Empty ground kept between two houses, as a share of a house's reach. */
const CLEARANCE = 1.5;
/** Houses never shrink below this, or they'd be too small to read. */
const MIN_SCALE = 0.4;

/**
 * Saved places a few kilometres apart sit a house-width apart on the map, so
 * at full size their houses touch. This picks one size for every house that
 * leaves clear ground between the closest pair, and only if that would take
 * them below MIN_SCALE does it nudge houses apart (places saved in the same
 * district can even share a point).
 *
 * `reach` is each house's half-diagonal at full size.
 */
export function spaceHouses(
  points: Point[],
  reach: number[],
): { scale: number; positions: Point[] } {
  const need = (i: number, j: number, scale: number) =>
    (reach[i] + reach[j]) * (1 + CLEARANCE) * scale;

  let scale = 1;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = Math.hypot(
        points[i].x - points[j].x,
        points[i].z - points[j].z,
      );
      scale = Math.min(scale, d / need(i, j, 1));
    }
  }
  scale = Math.max(MIN_SCALE, scale);

  // Push apart any pair still too close, half the shortfall each, until
  // nothing overlaps. Coincident points split along a fixed angle per pair.
  const positions = points.map((p) => ({ ...p }));
  for (let round = 0; round < 100; round++) {
    let moved = false;
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        let dx = positions[j].x - positions[i].x;
        let dz = positions[j].z - positions[i].z;
        let d = Math.hypot(dx, dz);
        const shortfall = need(i, j, scale) - d;
        if (shortfall <= 1e-6) continue;
        if (d < 1e-6) {
          const angle = (i * 7 + j * 3) * 0.9;
          dx = Math.cos(angle);
          dz = Math.sin(angle);
          d = 1;
        }
        const push = shortfall / 2 / d;
        positions[i].x -= dx * push;
        positions[i].z -= dz * push;
        positions[j].x += dx * push;
        positions[j].z += dz * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { scale, positions };
}

/** Distance from point p to the segment a-b. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const length = abx * abx + abz * abz;
  const t =
    length === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / length),
        );
  return Math.hypot(p.x - (a.x + abx * t), p.z - (a.z + abz * t));
}

/**
 * Where the pylon stands. It tries spots in rings round the houses' middle
 * and keeps the one with the shortest lines that is on land, clear of every
 * house, and from which no line passes over another house. If no spot passes
 * (houses boxed in), it takes the one that breaks the fewest of those rules.
 *
 * `reach` is each house's half-diagonal as built, `clear` how far the pylon
 * and its lines keep from a house, `land` the island outline.
 */
export function placeHub(
  houses: Point[],
  reach: number[],
  clear: number,
  land: [number, number][],
): Point {
  if (houses.length === 0) return { x: 0, z: 0 };
  const middle = {
    x: houses.reduce((sum, h) => sum + h.x, 0) / houses.length,
    z: houses.reduce((sum, h) => sum + h.z, 0) / houses.length,
  };
  const spread = Math.max(
    ...houses.map(
      (h, i) => Math.hypot(h.x - middle.x, h.z - middle.z) + reach[i],
    ),
  );

  // Inland by a margin, so the pylon doesn't stand on the sloping coast.
  const onLand = (p: Point) =>
    [
      [0, 0],
      [0.6, 0],
      [-0.6, 0],
      [0, 0.6],
      [0, -0.6],
    ].every(([dx, dz]) => isInsidePolygon([p.x + dx, p.z + dz], land));

  let best: { point: Point; faults: number; length: number } | null = null;
  const step = Math.max(0.4, clear);
  for (let radius = 0; radius <= spread + 4; radius += step) {
    const count = radius === 0 ? 1 : Math.max(8, Math.round(radius * 6));
    for (let k = 0; k < count; k++) {
      const angle = (k / count) * Math.PI * 2;
      const point = {
        x: middle.x + Math.cos(angle) * radius,
        z: middle.z + Math.sin(angle) * radius,
      };
      let faults = onLand(point) ? 0 : 1;
      let length = 0;
      houses.forEach((house, i) => {
        if (
          Math.hypot(point.x - house.x, point.z - house.z) <
          reach[i] + clear
        ) {
          faults += 1;
        }
        length += Math.hypot(point.x - house.x, point.z - house.z);
        houses.forEach((other, j) => {
          if (j === i) return;
          if (distanceToSegment(other, point, house) < reach[j] + clear * 0.5) {
            faults += 1;
          }
        });
      });
      if (
        !best ||
        faults < best.faults ||
        (faults === best.faults && length < best.length - 1e-9)
      ) {
        best = { point, faults, length };
      }
    }
  }
  return best!.point;
}

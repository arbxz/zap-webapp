import { describe, expect, it } from "vitest";

import { layoutLabels, type LayoutHouse } from "./labelLayout";

const house = (across: number, along: number): LayoutHouse => ({
  across,
  along,
  reach: 1,
  hides: 2,
});
const label = { width: 4, depth: 1.5 };
const GAP = 0.25;
const SPACING = 0.15;

describe("layoutLabels", () => {
  it("puts a lone label on the ground in front of its house", () => {
    const [spot] = layoutLabels([house(0, 0)], [label], GAP, SPACING);
    expect(spot.across).toBe(0);
    // Front edge of the house (reach 1) plus the gap, plus half the label.
    expect(spot.along).toBeCloseTo(1 + GAP + label.depth / 2);
  });

  it("moves a label aside when a house in front would hide it", () => {
    // The second house stands right where the first one's label would go,
    // nearer the camera.
    const spots = layoutLabels(
      [house(0, 0), house(0, 3)],
      [label, label],
      GAP,
      SPACING,
    );
    expect(spots[0].across).toBeGreaterThan(1 + GAP);
    expect(spots[0].along).toBe(0);
    // The house in front keeps its own front spot.
    expect(spots[1]).toEqual({ across: 0, along: 3 + 1 + GAP + 0.75 });
  });

  it("keeps clear of obstacles like the pylon", () => {
    const [spot] = layoutLabels([house(0, 0)], [label], GAP, SPACING, [
      { across: 0, along: 2, reach: 0.5, hides: 3 },
    ]);
    expect(spot.along).toBe(0);
    expect(Math.abs(spot.across)).toBeGreaterThan(1);
  });

  it("skips spots that aren't allowed, like ones over the sea", () => {
    const [spot] = layoutLabels(
      [house(0, 0)],
      [label],
      GAP,
      SPACING,
      [],
      // Only the left of the house is land.
      (rect) => rect.a1 <= 0,
    );
    expect(spot.across).toBeLessThan(0);
  });

  it("never lets two labels overlap, even when every spot is taken", () => {
    // Three houses in a tight row: the sides of the middle one are taken by
    // its neighbours.
    const houses = [house(-2.2, 0), house(0, 0), house(2.2, 0)];
    const spots = layoutLabels(
      houses,
      houses.map(() => label),
      GAP,
      SPACING,
    );
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const apart =
          Math.abs(spots[i].across - spots[j].across) >= label.width ||
          Math.abs(spots[i].along - spots[j].along) >= label.depth;
        expect(apart, `labels ${i} and ${j}`).toBe(true);
      }
    }
  });
});

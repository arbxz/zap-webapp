import { describe, expect, it } from "vitest";

import { geoToScene } from "./geo";
import {
  distanceToSegment,
  placeHub,
  spaceHouses,
  type Point,
} from "./houseLayout";
import { MAURITIUS_OUTLINE } from "./mauritius";
import { isInsidePolygon } from "./geo";
import coordinates from "@/constants/localityCoordinates.json";

const LAND: [number, number][] = MAURITIUS_OUTLINE.map(([lng, lat]) => {
  const { x, z } = geoToScene(lng, lat);
  return [x, z];
});
const COORDS = coordinates as unknown as Record<
  string,
  Record<string, [number, number, string]>
>;
const at = (district: string, locality: string): Point => {
  const [lat, lng] = COORDS[district][locality];
  return geoToScene(lng, lat);
};

/** Every pair of houses has clear ground between their footprints. */
function expectApart(positions: Point[], reach: number[], scale: number) {
  for (let i = 0; i < positions.length; i++) {
    for (let j = i + 1; j < positions.length; j++) {
      const d = Math.hypot(
        positions[i].x - positions[j].x,
        positions[i].z - positions[j].z,
      );
      expect(d, `houses ${i} and ${j}`).toBeGreaterThan(
        (reach[i] + reach[j]) * scale * 1.5,
      );
    }
  }
}

describe("spaceHouses", () => {
  it("leaves houses far apart at full size, where they are", () => {
    const points = [at("plainewilhems", "CUREPIPE"), at("moka", "MOKA")];
    const { scale, positions } = spaceHouses(points, [1, 1]);
    expect(scale).toBe(1);
    expect(positions).toEqual(points);
  });

  it("shrinks close houses so they don't touch", () => {
    // The three places from the bug report, a few km apart in the north.
    const points = [
      at("pamplemousses", "ARSENAL"),
      at("pamplemousses", "TROIS BOUTIQUES TRIOLET"),
      at("pamplemousses", "TROU AUX BICHES"),
    ];
    const reach = [1.1, 1.1, 1.1];
    const { scale, positions } = spaceHouses(points, reach);
    expect(scale).toBeLessThan(1);
    expectApart(positions, reach, scale);
  });

  it("separates places saved at the very same spot", () => {
    const point = at("pamplemousses", "ARSENAL");
    const reach = [1, 1, 1];
    const { scale, positions } = spaceHouses([point, point, point], reach);
    expectApart(positions, reach, scale);
  });
});

describe("placeHub", () => {
  it("stands on land, clear of the houses, with no line over another house", () => {
    const points = [
      at("pamplemousses", "ARSENAL"),
      at("pamplemousses", "TROIS BOUTIQUES TRIOLET"),
      at("pamplemousses", "TROU AUX BICHES"),
    ];
    const { scale, positions } = spaceHouses(points, [1.1, 1.1, 1.1]);
    const reach = positions.map(() => 1.1 * scale);
    const clear = scale;
    const hub = placeHub(positions, reach, clear, LAND);

    expect(isInsidePolygon([hub.x, hub.z], LAND)).toBe(true);
    positions.forEach((house, i) => {
      expect(Math.hypot(hub.x - house.x, hub.z - house.z)).toBeGreaterThan(
        reach[i] + clear * 0.99,
      );
      positions.forEach((other, j) => {
        if (i === j) return;
        expect(
          distanceToSegment(other, hub, house),
          `line to ${i} passes house ${j}`,
        ).toBeGreaterThan(reach[j]);
      });
    });
  });

  it("stands next to a lone house", () => {
    const house = at("plainewilhems", "CUREPIPE");
    const hub = placeHub([house], [1.1], 1, LAND);
    const d = Math.hypot(hub.x - house.x, hub.z - house.z);
    expect(d).toBeGreaterThan(2.1);
    expect(d).toBeLessThan(4);
  });
});

import { describe, expect, it } from "vitest";

import {
  KM_PER_UNIT,
  geoToScene,
  isInsidePolygon,
} from "@/components/community/geo";

describe("geoToScene", () => {
  it("puts north away from the camera (-z) and east to the right (+x)", () => {
    const portLouis = geoToScene(57.4989, -20.1619);
    const mahebourg = geoToScene(57.7, -20.4081);
    expect(portLouis.z).toBeLessThan(mahebourg.z);
    expect(portLouis.x).toBeLessThan(mahebourg.x);
  });

  it("keeps real distances: Port Louis to Curepipe is about 17 km", () => {
    const a = geoToScene(57.4989, -20.1619);
    const b = geoToScene(57.5259, -20.3163);
    const km = Math.hypot(a.x - b.x, a.z - b.z) * KM_PER_UNIT;
    expect(km).toBeGreaterThan(16);
    expect(km).toBeLessThan(18);
  });
});

describe("isInsidePolygon", () => {
  const square: [number, number][] = [
    [0, 0],
    [4, 0],
    [4, 4],
    [0, 4],
  ];

  it("finds points inside and outside", () => {
    expect(isInsidePolygon([2, 2], square)).toBe(true);
    expect(isInsidePolygon([5, 2], square)).toBe(false);
    expect(isInsidePolygon([2, -1], square)).toBe(false);
  });
});

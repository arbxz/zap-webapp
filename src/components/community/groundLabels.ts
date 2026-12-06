import * as THREE from "three";

import { isInsidePolygon } from "./geo";
import { layoutLabels, type LabelRect } from "./labelLayout";

/**
 * Text painted on the island in front of each house, instead of a card
 * floating over the canvas. Each label is a canvas texture on a flat plane a
 * hair above the ground, turned every frame so it reads upright from the
 * camera, and scaled with the camera's distance so it stays the same size on
 * screen.
 */

export type LabelTone = "title" | "body" | "muted" | "on" | "off";

export interface LabelLine {
  text: string;
  tone: LabelTone;
}

export interface GroundLabel {
  /** Same id as the place, so an unchanged label keeps its mesh. */
  id: string;
  lines: LabelLine[];
}

export interface LabelFonts {
  sans: string;
  mono: string;
}

/**
 * The land is light grey in both themes (#e2e2e6, #cfcfd4 on the dark page),
 * so the text is dark in both. The status colours are the page's success and
 * danger hues darkened until they pass 4.5:1 on the darker land: the tokens
 * themselves (--success-text, --danger-text) only reach 3.3:1 there.
 *   ink #040202: 13.3:1   muted #4d4d55: 5.4:1
 *   on #005c5a: 5.1:1     off #972f0c: 5.0:1
 */
const TONES: Record<
  LabelTone,
  { color: string; size: number; weight: number; mono?: boolean }
> = {
  title: { color: "#040202", size: 0.34, weight: 700, mono: true },
  body: { color: "#040202", size: 0.42, weight: 700 },
  muted: { color: "#4d4d55", size: 0.36, weight: 500 },
  on: { color: "#005c5a", size: 0.38, weight: 700 },
  off: { color: "#972f0c", size: 0.38, weight: 700 },
};
const LINE_GAP = 1.3;
/** Texture pixels per scene unit; enough to stay sharp when zoomed in. */
const PX_PER_UNIT = 160;
/** Space between the house's front edge and the label, in scene units. */
const GAP = 0.25;
/** Space kept between two labels, in scene units. */
const LABEL_SPACING = 0.15;
/** The fade-in, in milliseconds. */
const FADE_MS = 600;

interface LabelMesh {
  key: string;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** Size at scale 1, in scene units. */
  width: number;
  depth: number;
  bornAt: number;
}

function fontFor(tone: LabelTone, fonts: LabelFonts, px: number): string {
  const style = TONES[tone];
  return `${style.weight} ${px}px ${style.mono ? fonts.mono : fonts.sans}`;
}

function drawLabel(lines: LabelLine[], fonts: LabelFonts, halo: string) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas");

  const rows = lines.map((line) => {
    const px = Math.round(TONES[line.tone].size * PX_PER_UNIT);
    const text = line.tone === "title" ? line.text.toUpperCase() : line.text;
    ctx.font = fontFor(line.tone, fonts, px);
    return { ...line, text, px, width: ctx.measureText(text).width };
  });
  // Room for the halo's blur.
  const pad = Math.round(0.2 * PX_PER_UNIT);
  canvas.width = Math.ceil(Math.max(...rows.map((r) => r.width)) + pad * 2);
  canvas.height = Math.ceil(
    rows.reduce((sum, r) => sum + r.px * LINE_GAP, 0) + pad * 2,
  );

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  let y = pad;
  for (const row of rows) {
    ctx.font = fontFor(row.tone, fonts, row.px);
    // Mono titles get the page's wide label tracking.
    if (row.tone === "title") ctx.letterSpacing = `${row.px * 0.08}px`;
    else ctx.letterSpacing = "0px";
    // A soft glow in the land's own colour: invisible over land, and it
    // keeps a label readable where it has to reach past the coast.
    ctx.strokeStyle = halo;
    ctx.lineJoin = "round";
    ctx.lineWidth = row.px * 0.5;
    ctx.shadowColor = halo;
    ctx.shadowBlur = row.px * 0.4;
    ctx.strokeText(row.text, canvas.width / 2, y);
    ctx.shadowBlur = 0;
    ctx.strokeText(row.text, canvas.width / 2, y);
    ctx.fillStyle = TONES[row.tone].color;
    ctx.fillText(row.text, canvas.width / 2, y);
    y += row.px * LINE_GAP;
  }
  return canvas;
}

export interface GroundLabels {
  group: THREE.Group;
  /** Swap in new text; labels whose text didn't change keep their mesh. */
  set: (labels: GroundLabel[]) => void;
  /** The land's colour, for the glow behind the text. */
  setHalo: (color: string) => void;
  /**
   * Place each label next to its house (see layoutLabels). `toward` is the
   * flat direction from the scene toward the camera, `scale` how much to
   * grow the labels to keep their size on screen.
   */
  update: (options: {
    centres: THREE.Vector3[];
    reach: number[];
    /** How far behind each house it hides the ground from the camera. */
    hides: number[];
    /** Other things labels keep clear of, like the pylon. */
    obstacles: { centre: THREE.Vector3; reach: number; hides: number }[];
    toward: THREE.Vector3;
    scale: number;
    now: number;
    fade: boolean;
  }) => void;
  dispose: () => void;
}

/**
 * `land` is the island's outline in scene x and z: labels stay on it where
 * they can, since dark text over the sea vanishes on the dark page.
 */
export function createGroundLabels(
  fonts: LabelFonts,
  maxAnisotropy: number,
  groundHeight: number,
  land: [number, number][],
): GroundLabels {
  const group = new THREE.Group();
  let halo = "#e2e2e6";
  let meshes: LabelMesh[] = [];
  let current: GroundLabel[] = [];

  const build = (label: GroundLabel, key: string, bornAt: number) => {
    const canvas = drawLabel(label.lines, fonts, halo);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    // The ground is seen at a slant; anisotropic filtering keeps it sharp.
    texture.anisotropy = maxAnisotropy;
    const width = canvas.width / PX_PER_UNIT;
    const depth = canvas.height / PX_PER_UNIT;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        // Drawn on the land without fighting it for depth.
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    mesh.renderOrder = 1;
    return { key, mesh, width, depth, bornAt };
  };

  const free = (entry: LabelMesh) => {
    entry.mesh.geometry.dispose();
    entry.mesh.material.map?.dispose();
    entry.mesh.material.dispose();
  };

  const set = (labels: GroundLabel[]) => {
    current = labels;
    const old = new Map(meshes.map((m) => [m.key, m]));
    const next: LabelMesh[] = [];
    for (const label of labels) {
      const key = `${label.id}\n${label.lines.map((l) => l.text).join("\n")}`;
      const kept = old.get(key);
      if (kept) {
        old.delete(key);
        next.push(kept);
      } else {
        next.push(build(label, key, performance.now()));
      }
    }
    old.forEach((entry) => {
      group.remove(entry.mesh);
      free(entry);
    });
    meshes = next;
    meshes.forEach((m) => group.add(m.mesh));
  };

  // Draw every label again, keeping each one's fade where it was.
  const redraw = () => {
    const bornAt = new Map(meshes.map((m) => [m.key, m.bornAt]));
    meshes.forEach((m) => {
      group.remove(m.mesh);
      free(m);
    });
    meshes = [];
    set(current);
    meshes.forEach((m) => (m.bornAt = bornAt.get(m.key) ?? m.bornAt));
  };

  // Text drawn before the web fonts arrive falls back to a system font, so
  // load the faces the labels use (weights the page loads: see layout.tsx)
  // and redraw.
  Promise.all(
    (Object.keys(TONES) as LabelTone[]).map((tone) =>
      document.fonts?.load(fontFor(tone, fonts, 16)),
    ),
  ).then(redraw);

  const right = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const update: GroundLabels["update"] = ({
    centres,
    reach,
    hides,
    obstacles,
    toward,
    scale,
    now,
    fade,
  }) => {
    // Texture "up" points away from the camera, toward the house.
    const yaw = Math.atan2(toward.x, toward.z);
    right.crossVectors(up, toward).normalize();

    const spots = layoutLabels(
      centres.map((centre, i) => ({
        across: centre.dot(right),
        along: centre.dot(toward),
        reach: reach[i],
        hides: hides[i],
      })),
      meshes.map((entry) => ({
        width: entry.width * scale,
        depth: entry.depth * scale,
      })),
      GAP * scale,
      LABEL_SPACING * scale,
      obstacles.map((o) => ({
        across: o.centre.dot(right),
        along: o.centre.dot(toward),
        reach: o.reach,
        hides: o.hides,
      })),
      (rect: LabelRect) =>
        [
          [rect.a0, rect.t0],
          [rect.a1, rect.t0],
          [rect.a0, rect.t1],
          [rect.a1, rect.t1],
        ].every(([a, t]) =>
          isInsidePolygon(
            [right.x * a + toward.x * t, right.z * a + toward.z * t],
            land,
          ),
        ),
    );

    meshes.forEach((entry, i) => {
      const spot = spots[i];
      if (!spot) return;
      entry.mesh.position
        .copy(right)
        .multiplyScalar(spot.across)
        .addScaledVector(toward, spot.along)
        .setY(groundHeight + 0.01);
      // Lie flat, then turn about the vertical axis.
      entry.mesh.rotation.set(-Math.PI / 2, yaw, 0, "YXZ");
      entry.mesh.scale.setScalar(scale);
      const t = fade ? Math.min(1, (now - entry.bornAt) / FADE_MS) : 1;
      // Ease out, so the text settles in rather than stopping abruptly.
      entry.mesh.material.opacity = 1 - (1 - t) ** 3;
    });
  };

  return {
    group,
    set,
    setHalo: (color) => {
      if (color === halo) return;
      halo = color;
      redraw();
    },
    update,
    dispose: () => {
      meshes.forEach(free);
      meshes = [];
    },
  };
}

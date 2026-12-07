import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { geoToScene } from "./geo";
import { placeHub, spaceHouses } from "./houseLayout";
import {
  createGroundLabels,
  type GroundLabel,
  type LabelFonts,
} from "./groundLabels";
import { MAURITIUS_OUTLINE } from "./mauritius";
import { houseShape } from "./places";
import type { PowerStatus } from "./power";
import { buildPowerGrid, PYLON_HEIGHT, type PowerGrid } from "./powerLines";

// three.js takes plain colours, not CSS variables. INK mirrors the token in
// globals.css.
const INK = "#040202";
const WALL = "#ffffff";
const ROOF = "#f1f1f3";

// The island stays light grey in both themes; on the dark page it drops a
// shade so it doesn't glare next to the white houses.
const LAND = { light: "#e2e2e6", dark: "#cfcfd4" };
/**
 * The coast slopes down over a rounded bevel instead of a sheer wall.
 * COAST_SLOPE is the bevel's height, COAST_WIDTH how far it reaches out.
 */
const COAST_SLOPE = 0.35;
const COAST_WIDTH = 0.5;
/** Height of the island's flat top; houses stand on it. */
const LAND_HEIGHT = COAST_SLOPE;
/** How far the pylon and its lines keep from a house at full size. */
const LINE_CLEARANCE = 1;
/** Thickness of the dark silhouette round each house, in scene units. */
const OUTLINE = 0.07;
/**
 * A narrow field of view, like a long lens from further back: text lying on
 * the ground converges less toward the horizon, so it doesn't look italic.
 */
const FOV = 24;
const HALF_FOV = ((FOV / 2) * Math.PI) / 180;
/** The radius the whole-island view frames on a landscape stage. */
const ISLAND_RADIUS = 14.5;
/** Room kept round the houses when framing them: a house plus its label. */
const FRAME_MARGIN = 3.2;
/**
 * Half the height of ground the view spans when the label text is at the
 * size it was drawn for. Labels scale with the view to keep that size on
 * screen.
 */
const LABEL_VIEW = 6.9;
const FLOOR_HEIGHT = 1;
const GABLE_HEIGHT = 0.7;
const FLAT_ROOF_HEIGHT = 0.15;

/** What the scene needs to place a house: an id and a position. */
export interface ScenePlace {
  id: string;
  lat: number;
  lng: number;
}

export interface CommunitySceneOptions {
  dark: boolean;
  autoRotate: boolean;
  /** Whether the power pulses move; off for reduced motion. */
  powerMotion: boolean;
  /** The page's fonts, for the labels painted on the ground. */
  fonts: LabelFonts;
}

export interface CommunityScene {
  setDark: (dark: boolean) => void;
  setAutoRotate: (on: boolean) => void;
  setPowerMotion: (on: boolean) => void;
  /** Replace the houses and their power lines, e.g. when a place is saved. */
  setPlaces: (places: ScenePlace[]) => void;
  /** Power status for each house, in the same order as the places. */
  setPower: (statuses: PowerStatus[]) => void;
  /** Text on the ground in front of each house, same order as the places. */
  setLabels: (labels: GroundLabel[]) => void;
  /** Turn the camera round the island; positive is to the left. */
  turn: (radians: number) => void;
  /** Pause rendering while the scene is off screen. */
  setRunning: (running: boolean) => void;
  dispose: () => void;
}

/** thresholdAngle: faces meeting at a softer angle than this get no line. */
function withEdges(mesh: THREE.Mesh, thresholdAngle = 1): THREE.Group {
  const group = new THREE.Group();
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry, thresholdAngle),
    new THREE.LineBasicMaterial({ color: INK }),
  );
  group.add(mesh, edges);
  return group;
}

const outlineMaterial = new THREE.MeshBasicMaterial({
  color: INK,
  side: THREE.BackSide,
});

/**
 * A dark silhouette round a mesh: a copy grown by OUTLINE on every side
 * whose back faces show behind it (the "inverted hull" trick). It thickens
 * the outside edge, where the thin crease lines alone get lost.
 */
function addOutline(mesh: THREE.Mesh) {
  const geometry = mesh.geometry.clone();
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  geometry.translate(-centre.x, -centre.y, -centre.z);
  geometry.scale(
    (size.x + OUTLINE * 2) / size.x,
    (size.y + OUTLINE * 2) / size.y,
    (size.z + OUTLINE * 2) / size.z,
  );
  geometry.translate(centre.x, centre.y, centre.z);
  mesh.add(new THREE.Mesh(geometry, outlineMaterial));
}

function roofHeight(place: ScenePlace): number {
  const shape = houseShape(place.id);
  return (
    shape.floors * FLOOR_HEIGHT +
    (shape.roof === "gable" ? GABLE_HEIGHT : FLAT_ROOF_HEIGHT)
  );
}

/** A house at `position`, grown or shrunk by `scale` (see spaceHouses). */
function buildHouse(
  place: ScenePlace,
  position: THREE.Vector3,
  scale: number,
): THREE.Group {
  const group = new THREE.Group();
  const house = houseShape(place.id);
  const { width: w, depth: d } = house;
  const h = house.floors * FLOOR_HEIGHT;

  const wallMat = new THREE.MeshStandardMaterial({
    color: WALL,
    roughness: 0.9,
  });
  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  walls.position.y = h / 2;
  walls.castShadow = true;
  walls.receiveShadow = true;
  addOutline(walls);
  group.add(withEdges(walls));

  const roofMat = new THREE.MeshStandardMaterial({
    color: ROOF,
    roughness: 0.8,
  });
  if (house.roof === "gable") {
    const overhang = 0.15;
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2 - overhang, 0);
    shape.lineTo(w / 2 + overhang, 0);
    shape.lineTo(0, GABLE_HEIGHT);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: d + overhang * 2,
      bevelEnabled: false,
    });
    geo.translate(0, 0, -(d + overhang * 2) / 2);
    const roof = new THREE.Mesh(geo, roofMat);
    roof.position.y = h;
    roof.castShadow = true;
    addOutline(roof);
    group.add(withEdges(roof));
  } else {
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.2, FLAT_ROOF_HEIGHT, d + 0.2),
      roofMat,
    );
    slab.position.y = h + FLAT_ROOF_HEIGHT / 2;
    slab.castShadow = true;
    addOutline(slab);
    group.add(withEdges(slab));
  }

  group.position.copy(position).setY(LAND_HEIGHT);
  group.scale.setScalar(scale);
  return group;
}

/** Free a group's geometries and materials once it leaves the scene. */
function disposeGroup(group: THREE.Object3D) {
  group.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
      object.geometry.dispose();
      const materials = Array.isArray(object.material)
        ? object.material
        : [object.material];
      materials
        .filter((m) => m !== outlineMaterial)
        .forEach((m: THREE.Material) => m.dispose());
    }
  });
}

function buildIsland(material: THREE.Material): THREE.Group {
  // The shape is drawn in x/y and laid flat below, which sends shape y to
  // scene -z, so y is the negated scene z.
  const shape = new THREE.Shape(
    MAURITIUS_OUTLINE.map(([lng, lat]) => {
      const { x, z } = geoToScene(lng, lat);
      return new THREE.Vector2(x, -z);
    }),
  );
  const geometry = new THREE.ExtrudeGeometry(shape, {
    // The extrusion itself is a sliver: the bevel makes the height, rising
    // from the waterline (y = 0) to the flat top in four rounded steps. The
    // matching bevel underneath sits below the waterline, out of sight.
    depth: 0.001,
    bevelEnabled: true,
    bevelThickness: COAST_SLOPE,
    bevelSize: COAST_WIDTH,
    bevelOffset: -COAST_WIDTH,
    bevelSegments: 4,
  });
  const land = new THREE.Mesh(geometry, material);
  land.receiveShadow = true;
  // Rotate the group, not the mesh, so the coastline outline lies flat too.
  // 25 degrees hides the lines between bevel steps (22.5 degrees apart),
  // so the coast reads as one smooth slope.
  const island = withEdges(land, 25);
  island.rotation.x = -Math.PI / 2;
  return island;
}

export function createCommunityScene(
  container: HTMLElement,
  options: CommunitySceneOptions,
): CommunityScene {
  // failIfMajorPerformanceCaveat refuses software WebGL (SwiftShader,
  // llvmpipe), where the animation loop runs on the CPU and freezes the
  // page for seconds. The constructor then throws, and the component shows
  // the houses as a plain list instead.
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    failIfMajorPerformanceCaveat: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(0x000000, 0);

  const canvas = renderer.domElement;
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    "A map of Mauritius with a white house at each place you saved and a power line running to it. The list of places is next to the map. Drag sideways to turn the view.",
  );
  canvas.className = "block size-full";
  // Vertical swipes still scroll the page on touch screens; sideways drags turn the view.
  canvas.style.touchAction = "pan-y";
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 300);

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0, 0);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.autoRotateSpeed = 0.5;
  controls.autoRotate = options.autoRotate;
  // Landscape screens get a tilted view from the south. Portrait screens
  // look down from nearly overhead, which spreads the houses (and their
  // labels) further apart up and down the screen.
  const portrait = container.clientWidth < container.clientHeight;
  const polar = portrait ? 0.4 : 0.8;
  camera.position
    .setFromSpherical(
      new THREE.Spherical(ISLAND_RADIUS / Math.tan(HALF_FOV), polar, 0),
    )
    .add(controls.target);
  // Turn around the street only; the tilt stays put.
  controls.minPolarAngle = polar;
  controls.maxPolarAngle = polar;
  controls.update();

  scene.add(new THREE.HemisphereLight("#ffffff", "#bdbdc6", 1.5));
  const sun = new THREE.DirectionalLight("#ffffff", 1.4);
  sun.position.set(15, 30, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {
    left: -18,
    right: 18,
    top: 18,
    bottom: -18,
    far: 80,
  });
  sun.shadow.camera.updateProjectionMatrix();
  // Without a normal bias the flat island shades itself in a fine pattern
  // ("shadow acne") that reads as a grey wash.
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);

  const landMat = new THREE.MeshStandardMaterial({ roughness: 1 });
  scene.add(buildIsland(landMat));

  // What the camera frames: the saved houses, or the whole island when
  // there are none. The view eases toward it a little each frame.
  const goalTarget = new THREE.Vector3();
  let goalRadius = ISLAND_RADIUS;
  let goalDistance = ISLAND_RADIUS / Math.tan(HALF_FOV);
  const fit = () => {
    const halfV = HALF_FOV;
    const halfH = Math.atan(Math.tan(halfV) * camera.aspect);
    // Looking from nearly overhead, portrait screens lose less to the tilt.
    const radius = goalRadius * (portrait ? 0.85 : 1);
    goalDistance = radius / Math.tan(Math.min(halfV, halfH));
  };

  // Houses, lines and labels are rebuilt whenever the saved places change.
  let housesGroup = new THREE.Group();
  let grid: PowerGrid = buildPowerGrid(new THREE.Vector3(), []);
  let centres: THREE.Vector3[] = [];
  let reach: number[] = [];
  let roofs: number[] = [];
  // Things the labels keep clear of: the pylon and the lines near each house.
  let obstacles: { centre: THREE.Vector3; reach: number; height: number }[] =
    [];
  const land: [number, number][] = MAURITIUS_OUTLINE.map(([lng, lat]) => {
    const { x, z } = geoToScene(lng, lat);
    return [x, z];
  });
  const labels = createGroundLabels(
    options.fonts,
    renderer.capabilities.getMaxAnisotropy(),
    LAND_HEIGHT,
    land,
  );
  scene.add(housesGroup, grid.group, labels.group);
  let powerMotion = options.powerMotion;

  const setPlaces = (places: ScenePlace[]) => {
    scene.remove(housesGroup, grid.group);
    disposeGroup(housesGroup);
    disposeGroup(grid.group);

    // Places close together get smaller houses, nudged apart if they'd
    // still touch, so every house stands on its own.
    const fullReach = places.map((place) => {
      const { width, depth } = houseShape(place.id);
      return Math.hypot(width, depth) / 2;
    });
    const spaced = spaceHouses(
      places.map((place) => geoToScene(place.lng, place.lat)),
      fullReach,
    );
    const size = spaced.scale;
    centres = spaced.positions.map(
      ({ x, z }) => new THREE.Vector3(x, LAND_HEIGHT, z),
    );
    // Half the footprint's diagonal: how far from the centre a label sits.
    reach = fullReach.map((r) => r * size);
    roofs = places.map((place) => roofHeight(place) * size);

    // Frame the houses: their middle, out to the farthest one plus room for
    // a label. Houses spread wider than the island view get the island view.
    const middle = new THREE.Vector3();
    centres.forEach((c) => middle.add(c));
    if (centres.length) middle.divideScalar(centres.length);
    const spread = Math.max(0, ...centres.map((c) => c.distanceTo(middle)));
    // Smaller houses need less room round them; the labels keep enough.
    const margin = FRAME_MARGIN * Math.max(size, 0.7);
    const framed = centres.length > 0 && spread + margin < ISLAND_RADIUS;
    goalTarget.set(framed ? middle.x : 0, 0, framed ? middle.z : 0);
    goalRadius = framed ? spread + margin : ISLAND_RADIUS;
    fit();

    // The pylon stands on land, clear of the houses, where no line passes
    // over another house.
    const hubPoint = placeHub(centres, reach, LINE_CLEARANCE * size, land);
    const hub = new THREE.Vector3(hubPoint.x, LAND_HEIGHT, hubPoint.z);

    obstacles = places.length
      ? [{ centre: hub, reach: 0.5 * size, height: PYLON_HEIGHT * size }]
      : [];
    // A line leaves each house from the roof toward the pylon. Two points
    // along its first stretch keep a label from sitting under it.
    centres.forEach((centre, i) => {
      const toHub = hub.clone().sub(centre).setY(0);
      const length = toHub.length();
      toHub.normalize();
      for (const step of [1, 2]) {
        const along = reach[i] + step * 1.2 * size;
        if (along >= length) break;
        obstacles.push({
          centre: centre.clone().addScaledVector(toHub, along),
          reach: 0.6 * size,
          height: roofs[i],
        });
      }
    });

    housesGroup = new THREE.Group();
    places.forEach((place, i) =>
      housesGroup.add(buildHouse(place, centres[i], size)),
    );
    grid = buildPowerGrid(
      hub,
      centres.map((centre, i) => centre.clone().setY(LAND_HEIGHT + roofs[i])),
      size,
    );
    scene.add(housesGroup, grid.group);
  };

  const setDark = (dark: boolean) => {
    landMat.color.set(dark ? LAND.dark : LAND.light);
    labels.setHalo(dark ? LAND.dark : LAND.light);
  };
  setDark(options.dark);

  let width = 0;
  let height = 0;
  const resize = () => {
    width = container.clientWidth;
    height = container.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // Narrow screens move the camera back so the frame still fits.
    fit();
  };
  resize();
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  const turn = (radians: number) => {
    camera.position
      .sub(controls.target)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), radians)
      .add(controls.target);
    controls.update();
  };

  const offset = new THREE.Vector3();
  const towardCamera = new THREE.Vector3();
  const render = (time: number) => {
    // Ease the view toward its frame; reduced motion jumps straight there.
    const ease = powerMotion ? 0.08 : 1;
    offset.copy(camera.position).sub(controls.target);
    const distance = offset.length();
    controls.target.lerp(goalTarget, ease);
    camera.position
      .copy(controls.target)
      .addScaledVector(
        offset.normalize(),
        distance + (goalDistance - distance) * ease,
      );

    grid.update(time / 1000, powerMotion);
    controls.update();

    // Each label lies on the ground in front of its house, on the side
    // nearest the camera, whichever way the view turns.
    towardCamera.copy(camera.position).sub(controls.target).setY(0).normalize();
    labels.update({
      centres,
      reach,
      // A house of height h, seen from `polar` off vertical, hides the
      // ground up to h * tan(polar) behind it.
      hides: roofs.map((h) => h * Math.tan(polar)),
      obstacles: obstacles.map(({ centre, reach, height }) => ({
        centre,
        reach,
        hides: height * Math.tan(polar),
      })),
      toward: towardCamera,
      scale:
        (camera.position.distanceTo(controls.target) * Math.tan(HALF_FOV)) /
        LABEL_VIEW,
      now: time,
      fade: powerMotion,
    });
    renderer.render(scene, camera);
  };

  let running = false;
  const setRunning = (next: boolean) => {
    if (next === running) return;
    running = next;
    renderer.setAnimationLoop(next ? render : null);
  };
  setRunning(true);

  return {
    setDark,
    setAutoRotate: (on) => {
      controls.autoRotate = on;
    },
    setPowerMotion: (on) => {
      powerMotion = on;
    },
    setPlaces,
    setPower: (statuses) => statuses.forEach((s, i) => grid.setStatus(i, s)),
    setLabels: labels.set,
    turn,
    setRunning,
    dispose: () => {
      setRunning(false);
      resizeObserver.disconnect();
      controls.dispose();
      labels.dispose();
      disposeGroup(scene);
      renderer.dispose();
      canvas.remove();
    },
  };
}

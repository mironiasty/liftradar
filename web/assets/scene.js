// 3d.html?r=<country>/<id>: the resort in 3D. Drawn by liftradar-engine (DEVELOPMENT.md "3D engine",
// docs/3d-engine-plan.md) where the browser has WebGPU: the realistic map, every lift as what it is.
// Elsewhere, or when the engine can't load, as a diorama: a box around it cut out of Mapterhorn's
// terrain and floating on the page's background, with its own pistes draped on it, and the lifts as simple models drawn by three.js
// in the map's own WebGL context, so the terrain hides what's behind it: pylons, stations, the
// cable on two tracks, and cabins, chairs or bars moving along it.

import * as THREE from "https://cdnjs.cloudflare.com/ajax/libs/three.js/0.187.0/three.module.min.js";
import * as maplibregl from "maplibre-gl";
import { baseMap, cssColor, DEMS, darkMode, firstLabel, MAP_FONT } from "./basemap.js";
import { loadGroups, loadIndex, resortKey, SKI_URL } from "./data.js";
import { el } from "./dom.js";
import { pair } from "./format.js";
import { countryName, LANG, t } from "./i18n.js";
import { canonicalTo, resortPage } from "./pages.js";
import { addPistes, geometryBounds, loadSki, SKI_DIFFICULTIES, SKI_LIFT_TYPES, skiPoint, tileOf } from "./ski.js";
import { STATUS_COLORS, STATUS_LABELS, statusKey } from "./status.js";
import { liftLoader, updatedText } from "./widgets.js";
// The header's pin ("My region"), on every page.
import "./home-place.js";

const params = new URLSearchParams(location.search);
const KEY = params.get("r");
const DEM = "mapterhorn";

// Per lift type: pylon height and the longest span (m), the clearance the cable keeps over the
// ground, the gap between the two tracks, the carrier with its usual seats, spacing (m) and speed
// (m/s) when the data has no capacity or ride time, and how far it hangs below the cable. The
// stations are in stationDesign.
const GONDOLA = {
  pylon: 20,
  every: 350,
  clearance: 8,
  gauge: 6,
  carrier: "cabin",
  seats: 8,
  spacing: 60,
  speed: 5,
  hang: 3.6,
};
const DRAG = {
  pylon: 7,
  every: 150,
  clearance: 5.5,
  gauge: 1.6,
  carrier: "bar",
  seats: 2,
  spacing: 14,
  speed: 2.8,
  hang: 4.5,
};
const KINDS = {
  gondola: GONDOLA,
  mixed_lift: GONDOLA,
  cable_car: {
    pylon: 40,
    every: 1500,
    clearance: 15,
    gauge: 10,
    carrier: "tram",
    carriers: 1,
    seats: 80,
    speed: 9,
    hang: 5,
  },
  chair_lift: {
    pylon: 12,
    every: 250,
    clearance: 5,
    gauge: 5.5,
    carrier: "chair",
    seats: 4,
    spacing: 18,
    speed: 3,
    hang: 2.6,
  },
  "t-bar": DRAG,
  "j-bar": DRAG,
  platter: DRAG,
  drag_lift: DRAG,
  rope_tow: { pylon: 2.5, every: 80, clearance: 1, gauge: 0.8, carrier: null },
};
// Lifts on the ground stay lines on the map: funiculars, railways and magic carpets.
const AERIAL = Object.keys(KINDS);
// The ground is read every PROFILE_STEP metres along a lift; the cable sags by SAG of its span.
const PROFILE_STEP = 10;
const SAG = 0.015;

const OWN = darkMode() ? 0xe0503f : 0xd0342c;
const STEEL = darkMode() ? 0xb8bec6 : 0x7d838b;
const GLASS = 0x2c3846;
const CONCRETE = darkMode() ? 0x9a958c : 0xd4cfc4;
const CABLE = darkMode() ? 0xe6e6e6 : 0x2a2a2a;
const CABLE_GREY = 0x3a3d42;
const SHELL = darkMode() ? 0xc9cdd2 : 0xeef0f2;

const info = document.getElementById("info");
const showInfo = (...content) => info.replaceChildren(...content);

// The tiles' lifts within bounds, each once, and the runs through tunnels.
async function liftsIn(ski, bounds) {
  const [x0, y0] = tileOf([bounds.getWest(), bounds.getNorth()]);
  const [x1, y1] = tileOf([bounds.getEast(), bounds.getSouth()]);
  const tiles = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.push(`${x}/${y}`);
  const loaded = await Promise.all(
    tiles.map((path) =>
      fetch(`${SKI_URL}/10/${path}.json?b=${ski.build}`)
        .then((response) => (response.ok ? /** @type {Promise<SkiTile>} */ (response.json()) : null))
        .catch(() => null),
    ),
  );
  const lifts = new Map();
  const tunnels = new Map();
  for (const tile of loaded) {
    for (const lift of tile?.lifts ?? []) {
      const inside = lift.c.some(([lon, lat]) => bounds.contains([lon, lat]));
      if (inside && KINDS[lift.type]) lifts.set(lift.osm ?? JSON.stringify(lift.c[0]), lift);
    }
    for (const run of tile?.runs ?? []) {
      if (run.tunnel && run.c) tunnels.set(`${run.osm}:${run.c[0]}:${run.c.length}`, run);
    }
  }
  return { lifts: [...lifts.values()], tunnels: [...tunnels.values()] };
}

// Metres east and north of a point, flat: fine across a ski area.
function metresFrom([lon0, lat0]) {
  const k = Math.cos((lat0 * Math.PI) / 180) * 111_320;
  return ([lon, lat]) => [(lon - lon0) * k, (lat - lat0) * 111_320];
}

// The camera: over the area, looking the way its lifts go up, tilted.
function startView(corners, lifts, center) {
  const toM = metresFrom(center);
  let east = 0;
  let north = 0;
  for (const lift of lifts) {
    const [a, b] = bottomFirst(lift.c);
    const [ax, ay] = toM(a);
    const [bx, by] = toM(b);
    east += bx - ax;
    north += by - ay;
  }
  const bearing = lifts.length ? (Math.atan2(east, north) * 180) / Math.PI : 0;
  // The diorama's extent across and along the view: all of it in the frame, with room around.
  const points = corners;
  const rad = (bearing * Math.PI) / 180;
  let across = 600;
  let along = 600;
  if (points.length) {
    const xs = [];
    const ys = [];
    for (const p of points) {
      const [x, y] = toM(p);
      xs.push(x * Math.cos(rad) - y * Math.sin(rad));
      ys.push(x * Math.sin(rad) + y * Math.cos(rad));
    }
    across = Math.max(...xs) - Math.min(...xs);
    along = Math.max(...ys) - Math.min(...ys);
  }
  const box = document.getElementById("map").getBoundingClientRect();
  const metresPerPixelAtZ0 = (40_075_016 * Math.cos((center[1] * Math.PI) / 180)) / 512;
  const zoom = Math.min(
    Math.log2((box.width * 0.75 * metresPerPixelAtZ0) / across),
    Math.log2((box.height * 0.75 * metresPerPixelAtZ0) / (along * 0.7)),
  );
  return { center, zoom: Math.min(15.5, zoom), bearing, pitch: 55, maxPitch: 80 };
}

// Elevation tiles read as they are: no colour conversion, which would change the heights.
/** @type {ImageBitmapOptions} */
const DECODE = { colorSpaceConversion: "none", premultiplyAlpha: "none" };

// The diorama: the resort's box as it is, and everything outside it a flat base `base` metres
// high, so the box's edges drop as walls. The elevation tiles go through this protocol on the
// way to the map: tiles wholly outside are made flat without fetching them.
function registerDiorama(box, base) {
  const [west, south, east, north] = box;
  const value = base + 32768;
  const flat = [Math.floor(value / 256), Math.floor(value) % 256, Math.floor((value % 1) * 256)];
  const latOf = (row, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  maplibregl.addProtocol("diorama", async (params, abort) => {
    const [z, x, y] = params.url.slice("diorama://".length).split("/").map(Number);
    const n = 2 ** z;
    const { tiles, tileSize } = DEMS[DEM];
    const tileWest = (x / n) * 360 - 180;
    const tileEast = ((x + 1) / n) * 360 - 180;
    const tileNorth = latOf(y, n);
    const tileSouth = latOf(y + 1, n);
    const canvas = new OffscreenCanvas(tileSize, tileSize);
    const context = /** @type {OffscreenCanvasRenderingContext2D} */ (
      canvas.getContext("2d", { willReadFrequently: true })
    );
    const outside = tileEast < west || tileWest > east || tileNorth < south || tileSouth > north;
    let pixels;
    if (outside) {
      pixels = context.createImageData(tileSize, tileSize);
    } else {
      const url = tiles[0].replace("{z}", `${z}`).replace("{x}", `${x}`).replace("{y}", `${y}`);
      const response = await fetch(url, { signal: abort.signal });
      const image = await createImageBitmap(await response.blob(), DECODE);
      context.drawImage(image, 0, 0, tileSize, tileSize);
      pixels = context.getImageData(0, 0, tileSize, tileSize);
    }
    const data = pixels.data;
    for (let row = 0; row < tileSize; row++) {
      const lat = latOf(y + (row + 0.5) / tileSize, n);
      const inLat = lat >= south && lat <= north;
      for (let col = 0; col < tileSize; col++) {
        const lon = ((x + (col + 0.5) / tileSize) / n) * 360 - 180;
        if (inLat && lon >= west && lon <= east) continue;
        const i = (row * tileSize + col) * 4;
        data[i] = flat[0];
        data[i + 1] = flat[1];
        data[i + 2] = flat[2];
        data[i + 3] = 255;
      }
    }
    context.putImageData(pixels, 0, 0);
    const png = await canvas.convertToBlob({ type: "image/png" });
    return { data: await png.arrayBuffer() };
  });
  DEMS.diorama = { ...DEMS[DEM], tiles: ["diorama://{z}/{x}/{y}"] };
}

// The ground's elevation along the lifts: the DEM tiles they cross, at zoom 13 (a few metres a
// pixel), decoded here rather than asked of the map, whose terrain depends on what it shows.
const DEM_ZOOM = 13;
async function groundAlong(lifts) {
  const { tiles, tileSize } = DEMS[DEM];
  const n = 2 ** DEM_ZOOM;
  const pixel = ([lon, lat]) => {
    const rad = (lat * Math.PI) / 180;
    return [((lon + 180) / 360) * n, ((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n];
  };
  const wanted = new Set();
  for (const lift of lifts) {
    for (let i = 1; i < lift.c.length; i++) {
      const a = lift.c[i - 1];
      const b = lift.c[i];
      for (let k = 0; k <= 20; k++) {
        const [x, y] = pixel([a[0] + ((b[0] - a[0]) * k) / 20, a[1] + ((b[1] - a[1]) * k) / 20]);
        wanted.add(`${Math.floor(x)}/${Math.floor(y)}`);
      }
    }
  }
  const decoded = new Map();
  await Promise.all(
    [...wanted].map(async (key) => {
      const [x, y] = key.split("/");
      try {
        const url = tiles[0].replace("{z}", `${DEM_ZOOM}`).replace("{x}", x).replace("{y}", y);
        const image = await createImageBitmap(await (await fetch(url)).blob(), DECODE);
        const canvas = new OffscreenCanvas(tileSize, tileSize);
        const context = /** @type {OffscreenCanvasRenderingContext2D} */ (
          canvas.getContext("2d", { willReadFrequently: true })
        );
        context.drawImage(image, 0, 0, tileSize, tileSize);
        decoded.set(key, context.getImageData(0, 0, tileSize, tileSize).data);
      } catch {}
    }),
  );
  // Terrarium: R * 256 + G + B / 256 - 32768 metres; null outside the tiles read.
  return (lonLat) => {
    const [x, y] = pixel(lonLat);
    const data = decoded.get(`${Math.floor(x)}/${Math.floor(y)}`);
    if (!data) return null;
    // Bilinear, between the four pixels around the point (within the tile).
    const fx = Math.min(tileSize - 1.001, Math.max(0, (x % 1) * tileSize - 0.5));
    const fy = Math.min(tileSize - 1.001, Math.max(0, (y % 1) * tileSize - 0.5));
    const px = Math.floor(fx);
    const py = Math.floor(fy);
    const at = (cx, cy) => {
      const i = (cy * tileSize + cx) * 4;
      return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768;
    };
    const tx = fx - px;
    const ty = fy - py;
    const top = at(px, py) * (1 - tx) + at(px + 1, py) * tx;
    const bottom = at(px, py + 1) * (1 - tx) + at(px + 1, py + 1) * tx;
    return top * (1 - ty) + bottom * ty;
  };
}

// A lift's line from its bottom station, by the elevations OpenSkiData gives.
function bottomFirst(coords) {
  const a = coords[0][2];
  const b = coords[coords.length - 1][2];
  return a !== undefined && b !== undefined && a > b ? [...coords].reverse() : coords;
}

// A polyline with cumulative lengths, and the point and heading at any distance along it.
function path(points) {
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + points[i].distanceTo(points[i - 1]));
  const length = at[at.length - 1];
  return {
    points,
    length,
    sample(distance, position) {
      const d = Math.min(Math.max(distance, 0), length);
      let lo = 0;
      let hi = at.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (at[mid] <= d) lo = mid;
        else hi = mid;
      }
      const span = at[hi] - at[lo] || 1;
      position.lerpVectors(points[lo], points[hi], (d - at[lo]) / span);
      return Math.atan2(points[hi].x - points[lo].x, points[hi].z - points[lo].z);
    },
  };
}

// The models of the lifts, in metres around origin (x east, y up, z south).
function buildLifts(lifts, origin, elevation) {
  const o = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
  const s = o.meterInMercatorCoordinateUnits();
  /** @param {number[]} lonLat @param {number} alt */
  const local = ([lon, lat], alt) => {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0);
    return new THREE.Vector3((m.x - o.x) / s, alt, (m.y - o.y) / s);
  };
  const pylons = [];
  const stations = [];
  const cables = [];
  const carriers = [];
  for (const lift of lifts) {
    const kind = KINDS[lift.type];
    const coords = bottomFirst(lift.c);
    const plan = coords.map((c) => local(c, 0));
    const lengths = [0];
    for (let i = 1; i < plan.length; i++) lengths.push(lengths[i - 1] + plan[i].distanceTo(plan[i - 1]));
    const total = lengths[lengths.length - 1];
    if (total < 20) continue;
    // The point along the line at a distance, in plan and on the map.
    const along = (d) => {
      let i = 1;
      while (i < lengths.length - 1 && lengths[i] < d) i++;
      const t = Math.min(1, Math.max(0, (d - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1)));
      const a = coords[i - 1];
      const b = coords[i];
      const ele = a[2] !== undefined && b[2] !== undefined ? a[2] + (b[2] - a[2]) * t : undefined;
      return { lonLat: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ele, segment: i };
    };
    // The ground every PROFILE_STEP metres.
    const steps = Math.ceil(total / PROFILE_STEP);
    const profile = [];
    for (let k = 0; k <= steps; k++) {
      const d = (k * total) / steps;
      const { lonLat, ele } = along(d);
      profile.push({ d, ground: elevation(lonLat) ?? ele ?? 0 });
    }
    const groundAt = (d) => profile[Math.round((d / total) * steps)].ground;
    // Supports: the stations, the bends, then pylons where the cable would come too close to the
    // ground, or a span would be too long.
    const design = stationDesign(lift, kind);
    const support = (d, kindOf) => {
      const g = groundAt(d);
      const height = kindOf === "station" ? design.cable : kind.pylon;
      return { d, ground: g, top: g + height, kind: kindOf };
    };
    const supports = [support(0, "station"), support(total, "station")];
    for (let i = 1; i < plan.length - 1; i++) {
      const before = plan[i]
        .clone()
        .sub(plan[i - 1])
        .normalize();
      const after = plan[i + 1].clone().sub(plan[i]).normalize();
      if (before.dot(after) < Math.cos((4 * Math.PI) / 180)) supports.push(support(lengths[i], "pylon"));
    }
    supports.sort((a, b) => a.d - b.d);
    const cableAt = (a, b, d) => {
      const t = (d - a.d) / (b.d - a.d);
      return a.top + (b.top - a.top) * t - (b.d - a.d) * SAG * 4 * t * (1 - t);
    };
    for (let round = 0; round < 80; round++) {
      /** @type {number | null} */
      let worst = null;
      for (let i = 0; i < supports.length - 1 && !worst; i++) {
        const a = supports[i];
        const b = supports[i + 1];
        let lowest = { clearance: Infinity };
        for (const p of profile) {
          if (p.d <= a.d + PROFILE_STEP || p.d >= b.d - PROFILE_STEP) continue;
          const clearance = cableAt(a, b, p.d) - p.ground;
          if (clearance < lowest.clearance) lowest = { clearance, d: p.d };
        }
        if (lowest.clearance < kind.clearance) worst = lowest.d;
        else if (b.d - a.d > kind.every) worst = (a.d + b.d) / 2;
      }
      if (worst === null) break;
      supports.push(support(worst, "pylon"));
      supports.sort((a, b) => a.d - b.d);
    }
    // Each support's direction (the bends' halfway) and its side, for the two tracks.
    const directionAt = (d) => {
      const { segment } = along(d);
      return plan[segment]
        .clone()
        .sub(plan[segment - 1])
        .setY(0)
        .normalize();
    };
    for (const p of supports) {
      const here = along(p.d).lonLat;
      const direction =
        p.kind === "pylon" && p.d > 1 && p.d < total - 1
          ? directionAt(p.d - 1)
              .add(directionAt(p.d + 1))
              .normalize()
          : directionAt(Math.min(Math.max(p.d, 1), total - 1));
      p.heading = Math.atan2(direction.x, direction.z);
      p.side = new THREE.Vector3(direction.z, 0, -direction.x).multiplyScalar(kind.gauge / 2);
      p.base = local(here, p.ground);
      p.head = local(here, p.top);
      // A station faces its line: the top one looks back down it.
      if (p.kind === "station") {
        stations.push({ position: p.base, heading: p.d > 0 ? p.heading + Math.PI : p.heading, design, kind });
      } else pylons.push({ position: p.base, height: p.top - p.ground, heading: p.heading, kind });
    }
    // Two tracks, sagging between supports: up on the right, down on the left.
    const track = (sign) => {
      const points = [];
      for (let i = 0; i < supports.length - 1; i++) {
        const a = supports[i];
        const b = supports[i + 1];
        const from = a.head.clone().addScaledVector(a.side, sign);
        const to = b.head.clone().addScaledVector(b.side, sign);
        const parts = Math.max(4, Math.ceil((b.d - a.d) / 25));
        for (let k = 0; k < parts; k++) {
          const t = k / parts;
          const p = from.clone().lerp(to, t);
          p.y -= (b.d - a.d) * SAG * 4 * t * (1 - t);
          points.push(p);
        }
      }
      const last = supports[supports.length - 1];
      points.push(last.head.clone().addScaledVector(last.side, sign));
      return points;
    };
    // Round the bullwheels: half a turn behind each station, from one track to the other.
    const turn = (p, from, behind) => {
      const back = new THREE.Vector3(Math.sin(p.heading), 0, Math.cos(p.heading)).multiplyScalar(
        behind * (kind.gauge / 2),
      );
      const points = [];
      for (let k = 1; k < 16; k++) {
        const a = (k / 16) * Math.PI;
        points.push(
          p.head
            .clone()
            .addScaledVector(p.side, from * Math.cos(a))
            .addScaledVector(back, Math.sin(a)),
        );
      }
      return points;
    };
    const up = track(1);
    const down = track(-1).reverse();
    const top = turn(supports[supports.length - 1], 1, 1);
    const bottom = turn(supports[0], -1, -1);
    cables.push(up, [up[up.length - 1], ...top, down[0]], down, [down[down.length - 1], ...bottom, up[0]]);
    if (kind.carrier) {
      const loop = path([...up, ...top, ...down, ...bottom]);
      // Speed from the ride time, spacing from the capacity: as the lift runs, when the data has them.
      const speed = lift.duration ? Math.min(12, Math.max(1, total / lift.duration)) : kind.speed;
      const seats = lift.occupancy ?? kind.seats ?? 1;
      const spacing = lift.capacity ? Math.min(400, Math.max(8, (speed * 3600 * seats) / lift.capacity)) : kind.spacing;
      const count = kind.carriers ? kind.carriers * 2 : Math.max(2, Math.floor(loop.length / spacing));
      for (let i = 0; i < count; i++) {
        carriers.push({ loop, offset: (i * loop.length) / count, speed, model: carrierModel(kind, seats, lift) });
      }
    }
  }
  return { pylons, stations, cables, carriers };
}

// The mouths of the runs' tunnels: at each end, the portal on the ground, facing away from the
// tunnel (+z out).
function tunnelPortals(tunnels, origin, elevation) {
  const o = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
  const s = o.meterInMercatorCoordinateUnits();
  /** @param {number[]} lonLat @param {number} alt */
  const local = ([lon, lat], alt) => {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0);
    return new THREE.Vector3((m.x - o.x) / s, alt, (m.y - o.y) / s);
  };
  const portals = [];
  for (const run of tunnels) {
    const c = run.c;
    for (const [end, inside] of [
      [c[0], c[1]],
      [c[c.length - 1], c[c.length - 2]],
    ]) {
      const out = local(end, 0).sub(local(inside, 0));
      portals.push({ position: local(end, elevation(end) ?? 0), heading: Math.atan2(out.x, out.z) });
    }
  }
  return portals;
}

// A tunnel portal: a concrete face sunk a little into the slope, with the dark mouth.
/** @type {any} */
let portal = null;
function portalModel() {
  portal ??= merge([
    [box(8, 6.5, 4, 0, 2.25, -1.2), CONCRETE],
    [box(8.6, 0.6, 4.4, 0, 5.6, -1.2), CONCRETE],
    [box(5, 3.8, 0.4, 0, 2.1, 0.85), GLASS],
  ]);
  return portal;
}

// Parts of a model in one geometry: [geometry, colour] pairs, coloured per vertex.
function merge(parts) {
  const positions = [];
  const normals = [];
  const colors = [];
  const color = new THREE.Color();
  for (const [geometry, hex] of parts) {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    positions.push(...flat.attributes.position.array);
    normals.push(...flat.attributes.normal.array);
    color.setHex(hex);
    for (let i = 0; i < flat.attributes.position.count; i++) colors.push(color.r, color.g, color.b);
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return merged;
}
const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
// A vertical tube from y up h, tapering from bottom to top radius.
const tube = (top, bottom, h, x = 0, y = 0, z = 0) =>
  new THREE.CylinderGeometry(top, bottom, h, 12).translate(x, y + h / 2, z);
// A horizontal wheel (a bullwheel) of radius r at y.
const wheel = (r, y, x = 0, z = 0) => new THREE.CylinderGeometry(r, r, 0.3, 32).translate(x, y, z);
// A small vertical wheel turning along z (a sheave), at x, y, z.
const sheave = (r, x, y, z) => new THREE.CylinderGeometry(r, r, 0.1, 12).rotateZ(Math.PI / 2).translate(x, y, z);
// A round bar from a to b ([x, y, z]).
function beam(a, b, r) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const along = to.clone().sub(from);
  const geometry = new THREE.CylinderGeometry(r, r, along.length(), 6);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.normalize()));
  return geometry.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}
// A plan (a THREE.Shape in x and -z) raised into a solid from y to y + h.
function raise(shape, h, y = 0, bevel = 0) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    curveSegments: 8,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  return geometry.rotateX(-Math.PI / 2).translate(0, y, 0);
}
// A rectangle w by d with corners rounded by r, centred.
function roundedRect(w, d, r) {
  const s = new THREE.Shape();
  const x = w / 2;
  const z = d / 2;
  s.moveTo(-x + r, -z);
  s.lineTo(x - r, -z);
  s.quadraticCurveTo(x, -z, x, -z + r);
  s.lineTo(x, z - r);
  s.quadraticCurveTo(x, z, x - r, z);
  s.lineTo(-x + r, z);
  s.quadraticCurveTo(-x, z, -x, z - r);
  s.lineTo(-x, -z + r);
  s.quadraticCurveTo(-x, -z, -x + r, -z);
  return s;
}
// A box with rounded vertical edges, centred on x, y, z.
const roundedBox = (w, h, d, r, x = 0, y = 0, z = 0) => raise(roundedRect(w, d, r), h, y - h / 2).translate(x, 0, z);
// A terminal's plan: as wide as w, from the bullwheel's round end behind (-z) to length in front
// (+z, towards the line).
function terminalPlan(w, length) {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, -length);
  s.lineTo(w / 2, -length);
  s.lineTo(w / 2, 0);
  s.absarc(0, 0, w / 2, 0, Math.PI, false);
  s.lineTo(-w / 2, -length);
  return s;
}

// What a lift's stations look like: detachable lifts (gondolas, and chairlifts of four seats or
// more, which mostly are) have a long housing over the bullwheel and the slow section; fixed-grip
// chairlifts show their bullwheel on a column; drag lifts a small wheel on a post; cable cars a
// hall the car drives into. `cable`: the cable's height at the station.
function stationDesign(lift, kind) {
  const seats = lift.occupancy ?? kind.seats ?? 1;
  if (lift.type === "cable_car") return { name: "tram", cable: 14 };
  if (kind.carrier === "cabin") return { name: "gondola", cable: 7 };
  if (kind.carrier === "chair") return { name: seats >= 4 ? "detachable" : "fixed", cable: 4.4 };
  if (lift.type === "rope_tow") return { name: "tow", cable: 1.2 };
  return { name: "drag", cable: 3.5 };
}

// A small operator's cabin beside a station, at x, z, on a floor at y.
const cabin = (x, y, z) => [
  [box(3, 2.6, 3, x, y + 1.3, z), SHELL],
  [box(3.05, 1, 3.05, x, y + 1.7, z), GLASS],
  [box(3.5, 0.3, 3.5, x, y + 2.75, z), OWN],
];

// The station models, the bullwheel at the origin, the line towards +z.
const stationModels = new Map();
function stationModel(design, kind) {
  const key = `${design.name}:${kind.gauge}`;
  if (stationModels.has(key)) return stationModels.get(key);
  const g = kind.gauge;
  const h = design.cable;
  let parts;
  if (design.name === "gondola" || design.name === "detachable") {
    // The housing over the cable, open below for the carriers, on four columns, over a platform.
    const w = g + (design.name === "gondola" ? 5 : 4);
    const length = design.name === "gondola" ? 26 : 20;
    const floor = design.name === "gondola" ? 1 : 1.2;
    const shell = design.name === "gondola" ? 3.4 : 2.6;
    const bottom = h - shell / 2;
    const columns = [-1, 1].flatMap((x) =>
      [0.15, 0.85].map((t) => [tube(0.35, 0.45, bottom - floor, (x * w) / 2.6, floor, length * t), STEEL]),
    );
    parts = [
      [box(w + 3, floor, length + w / 2 + 3, 0, floor / 2, (length - w / 2) / 2), CONCRETE],
      ...columns,
      [raise(terminalPlan(w, length), shell, bottom, 0.3), SHELL],
      [raise(terminalPlan(w + 0.9, length + 0.45), shell * 0.22, h - 0.1), OWN],
      [wheel(g / 2, h), STEEL],
      ...cabin(w / 2 + 3.5, floor, length * 0.75),
    ];
  } else if (design.name === "fixed") {
    // The bullwheel on a column, the drive above it, a loading platform and a hut.
    parts = [
      [tube(0.45, 0.6, h - 0.15), STEEL],
      [box(1.4, 0.4, 1.4, 0, h - 0.35, 0), STEEL],
      [wheel(g / 2, h), STEEL],
      [box(2.2, 1.4, 2.4, 0, h + 0.9, -0.3), OWN],
      [box(g + 3, 1.2, 7, 0, 0.6, 4.5), CONCRETE],
      ...cabin(g / 2 + 3, 0, 4),
    ];
  } else if (design.name === "drag") {
    parts = [
      [tube(0.2, 0.28, h), STEEL],
      [wheel(g / 2 + 0.1, h), STEEL],
      [box(1.2, 0.9, 1.4, 0, h + 0.6, -0.2), OWN],
      [box(2.2, 2.3, 2.6, g / 2 + 2.2, 1.15, 1.5), SHELL],
      [box(2.25, 0.8, 2.65, g / 2 + 2.2, 1.6, 1.5), GLASS],
      [box(2.6, 0.25, 3, g / 2 + 2.2, 2.4, 1.5), OWN],
    ];
  } else if (design.name === "tow") {
    parts = [
      [tube(0.1, 0.12, h), STEEL],
      [wheel(g / 2 + 0.1, h), STEEL],
    ];
  } else {
    // A cable car's hall, the car driving into it; the beam carrying the ropes in front.
    parts = [
      [box(18, 17, 24, 0, 8.5, -6), CONCRETE],
      [box(11, 9, 0.6, 0, 9.5, 6.05), GLASS],
      [box(19, 0.8, 25, 0, 17.4, -6), OWN],
      [box(g + 3, 1.2, 4, 0, h, 7.5), STEEL],
      [box(2, h - 0.6, 2, 0, (h - 0.6) / 2, 8), CONCRETE],
    ];
  }
  const model = merge(parts);
  stationModels.set(key, model);
  return model;
}

// A pylon's shaft, of height 1 (scaled to the pylon's): a tube for chairlifts and gondolas, a
// lattice tower for cable cars, a pole for drag lifts.
const shaftModels = new Map();
function shaftModel(kind) {
  const name = kind.pylon >= 30 ? "lattice" : kind.pylon > 6 ? "tube" : "pole";
  if (shaftModels.has(name)) return shaftModels.get(name);
  let parts;
  if (name === "lattice") {
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const at = (c, y) => [c[0] * (2.2 - 1.4 * y), y, c[1] * (2.2 - 1.4 * y)];
    parts = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      parts.push([beam(at(a, 0), at(a, 1), 0.18), STEEL]);
      for (let k = 0; k < 4; k++) {
        const y0 = k / 4;
        const y1 = (k + 1) / 4;
        parts.push([beam(at(a, y0), at(b, y1), 0.06), STEEL]);
        parts.push([beam(at(a, y1), at(b, y1), 0.06), STEEL]);
      }
    }
  } else if (name === "tube") {
    parts = [[tube(0.32, 0.5, 1), STEEL]];
  } else {
    parts = [[tube(0.14, 0.2, 1), STEEL]];
  }
  const model = merge(parts);
  shaftModels.set(name, model);
  return model;
}

// A pylon's head, at its top: the cross arm, a train of sheaves under each track, and a catwalk
// with a railing along the arm.
const headModels = new Map();
function pylonHead(kind) {
  if (headModels.has(kind)) return headModels.get(kind);
  const g = kind.gauge;
  const small = kind.pylon <= 6;
  const train = small ? 0.8 : Math.min(5, 1.6 + kind.pylon / 10);
  const wheels = small ? 2 : Math.max(4, Math.round(train / 0.6));
  const r = small ? 0.12 : 0.22;
  /** @type {[THREE.BufferGeometry, number][]} */
  const parts = [
    [box(g + (small ? 0.5 : 1.6), small ? 0.2 : 0.5, small ? 0.2 : 0.5, 0, 0.3, 0), STEEL],
    [box(small ? 0.3 : 0.7, 0.25, small ? 0.3 : 0.7, 0, 0.62, 0), STEEL],
  ];
  for (const x of [-g / 2, g / 2]) {
    parts.push([box(0.12, 0.25, train, x, -0.05, 0), STEEL]);
    for (let i = 0; i < wheels; i++) {
      parts.push([sheave(r, x, -0.2 - r, -train / 2 + (train * (i + 0.5)) / wheels), CABLE_GREY]);
    }
  }
  if (!small) {
    parts.push([box(g + 1.6, 0.06, 0.9, 0, 0.1, 0.75), STEEL]);
    parts.push([box(g + 1.6, 0.05, 0.05, 0, 1.1, 1.18), STEEL]);
  }
  const model = merge(parts);
  headModels.set(kind, model);
  return model;
}

// The carriers, hanging from the cable at their origin (the grip), facing +z, the way they go.
const models = new Map();
function carrierModel(kind, seats, lift) {
  const key = `${kind.carrier}:${seats}:${kind.hang}:${lift.type}:${lift.bubble ? 1 : 0}`;
  if (models.has(key)) return key;
  const h = kind.hang;
  let parts;
  if (kind.carrier === "cabin") {
    // A gondola cabin sized by its seats: grip, hanger, roof, windows, body and floor.
    const w = 1.5 + 0.09 * seats;
    const body = 2.1 + 0.02 * seats;
    const top = -h - 0.25;
    parts = [
      [box(0.45, 0.45, 1.1, 0, -0.2, 0), STEEL],
      [box(0.14, h - 0.4, 0.14, 0, -h / 2 - 0.15, 0), STEEL],
      [box(0.9, 0.15, 0.9, 0, -h + 0.05, 0), STEEL],
      [roundedBox(w * 0.88, 0.28, w * 0.84, 0.35, 0, top + 0.1, 0), STEEL],
      [roundedBox(w, body * 0.45, w * 0.94, 0.4, 0, top - body * 0.225, 0), GLASS],
      [roundedBox(w, body * 0.55, w * 0.94, 0.4, 0, top - body * 0.45 - body * 0.275, 0), OWN],
      [roundedBox(w * 0.9, 0.12, w * 0.85, 0.35, 0, top - body - 0.06, 0), STEEL],
    ];
  } else if (kind.carrier === "tram") {
    // A cable car: the carriage on the ropes, the hanger, a big rounded cabin.
    const length = Math.min(12, 4 + seats * 0.06);
    parts = [
      [box(1.4, 0.7, 4.5, 0, -0.3, 0), STEEL],
      ...[-1.6, -0.5, 0.5, 1.6].map((z) => [sheave(0.3, 0, 0.1, z), CABLE_GREY]),
      [box(0.3, h, 0.3, 0, -h / 2 - 0.5, -0.6), STEEL],
      [box(0.3, h, 0.3, 0, -h / 2 - 0.5, 0.6), STEEL],
      [roundedBox(3.2, 0.35, length * 0.75, 0.6, 0, -h - 0.6, 0), STEEL],
      [roundedBox(3.4, 1.3, length, 0.9, 0, -h - 1.4, 0), GLASS],
      [roundedBox(3.4, 1.8, length, 0.9, 0, -h - 2.95, 0), OWN],
    ];
  } else if (kind.carrier === "chair") {
    // A chair as wide as its seats: grip, hanger, the bar behind the back and the side posts,
    // seat, sloping back, armrests, the safety bar and its footrest.
    const w = 0.2 + 0.6 * seats;
    const y = -h;
    parts = [
      [box(0.35, 0.35, 0.6, 0, -0.15, 0), STEEL],
      [box(0.12, h - 0.75, 0.12, 0, -h / 2 + 0.1, -0.35), STEEL],
      [box(w, 0.1, 0.1, 0, y + 0.95, -0.35), STEEL],
      [box(0.08, 0.95, 0.08, -w / 2, y + 0.5, -0.35), STEEL],
      [box(0.08, 0.95, 0.08, w / 2, y + 0.5, -0.35), STEEL],
      [roundedBox(w, 0.18, 0.6, 0.06, 0, y, 0.05), OWN],
      [roundedBox(w, 0.75, 0.12, 0.05, 0, y + 0.45, -0.25).rotateX(-0.18), OWN],
      [box(0.07, 0.07, 0.65, -w / 2, y + 0.35, 0.05), STEEL],
      [box(0.07, 0.07, 0.65, w / 2, y + 0.35, 0.05), STEEL],
      [box(w, 0.06, 0.06, 0, y + 0.85, 0.55), STEEL],
      [box(0.06, 0.06, 0.95, -w / 2 + 0.05, y + 0.85, 0.1), STEEL],
      [box(w * 0.9, 0.06, 0.06, 0, y - 0.45, 0.6), STEEL],
      [box(0.05, 1.3, 0.05, 0, y + 0.2, 0.58), STEEL],
    ];
    if (lift.bubble) parts.push([roundedBox(w + 0.1, 0.95, 0.65, 0.25, 0, y + 1.2, 0.35), GLASS]);
  } else if (lift.type === "platter") {
    parts = [
      [box(0.25, 0.5, 0.25, 0, -0.25, 0), STEEL],
      [box(0.03, h, 0.03, 0, -h / 2 - 0.5, 0), STEEL],
      [new THREE.CylinderGeometry(0.22, 0.22, 0.05, 16).translate(0, -h - 0.5, 0), OWN],
    ];
  } else {
    const half = lift.type === "j-bar";
    parts = [
      [box(0.25, 0.5, 0.25, 0, -0.25, 0), STEEL],
      [box(0.03, h, 0.03, 0, -h / 2 - 0.5, 0), STEEL],
      [box(0.05, 0.4, 0.05, 0, -h - 0.7, 0), STEEL],
      [box(half ? 0.55 : 1.1, 0.07, 0.07, half ? 0.27 : 0, -h - 0.9, 0), OWN],
    ];
  }
  models.set(key, merge(parts));
  return key;
}

// three.js in MapLibre's WebGL context, sharing its depth with the terrain.
function liftLayer(map, lifts, origin, elevation, tunnels = []) {
  let scene;
  let camera;
  let renderer;
  let moving = [];
  let transform;
  const animate = { on: true };
  const material = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.05 });
  /** @type {import("maplibre-gl").CustomLayerInterface & { animate: { on: boolean }, place(seconds: number): void }} */
  const layer = {
    id: "lifts-3d",
    type: "custom",
    renderingMode: "3d",
    animate,
    onAdd(_, gl) {
      camera = new THREE.Camera();
      scene = new THREE.Scene();
      // Light from the north-west, as the hillshading.
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 0.9));
      const sun = new THREE.DirectionalLight(0xffffff, 1.4);
      sun.position.set(-1, 1.6, -1);
      scene.add(sun);
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      const o = maplibregl.MercatorCoordinate.fromLngLat(origin, 0);
      const s = o.meterInMercatorCoordinateUnits();
      transform = new THREE.Matrix4()
        .makeTranslation(o.x, o.y, o.z)
        .scale(new THREE.Vector3(s, -s, s))
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      const model = buildLifts(lifts, origin, elevation);
      model.portals = tunnelPortals(tunnels, origin, elevation);
      const q = new THREE.Quaternion();
      const yAxis = new THREE.Vector3(0, 1, 0);
      const one = new THREE.Vector3(1, 1, 1);
      // One instanced mesh per geometry, placed by place(item) => Matrix4.
      const instanced = (geometry, items, place) => {
        const mesh = new THREE.InstancedMesh(geometry, material(), items.length);
        items.forEach((item, i) => {
          mesh.setMatrixAt(i, place(item));
        });
        scene.add(mesh);
      };
      const byKind = (items) => {
        const groups = new Map();
        for (const item of items) {
          if (!groups.has(item.kind)) groups.set(item.kind, []);
          groups.get(item.kind).push(item);
        }
        return groups;
      };
      const footing = merge([[box(1.8, 0.5, 1.8, 0, 0.2, 0), CONCRETE]]);
      for (const [kind, pylons] of byKind(model.pylons)) {
        instanced(shaftModel(kind), pylons, (p) =>
          new THREE.Matrix4().compose(
            p.position,
            q.setFromAxisAngle(yAxis, p.heading),
            new THREE.Vector3(1, p.height, 1),
          ),
        );
        if (kind.pylon > 6) {
          instanced(footing, pylons, (p) =>
            new THREE.Matrix4().compose(p.position, q.setFromAxisAngle(yAxis, p.heading), one),
          );
        }
        instanced(pylonHead(kind), pylons, (p) =>
          new THREE.Matrix4().compose(
            p.position.clone().setY(p.position.y + p.height),
            q.setFromAxisAngle(yAxis, p.heading),
            one,
          ),
        );
      }
      const designs = new Map();
      for (const station of model.stations) {
        const geometry = stationModel(station.design, station.kind);
        if (!designs.has(geometry)) designs.set(geometry, []);
        designs.get(geometry).push(station);
      }
      for (const [geometry, stations] of designs) {
        instanced(geometry, stations, (p) =>
          new THREE.Matrix4().compose(p.position, q.setFromAxisAngle(yAxis, p.heading), one),
        );
      }
      // The tunnels' mouths, facing out.
      instanced(portalModel(), model.portals, (p) =>
        new THREE.Matrix4().compose(p.position, q.setFromAxisAngle(yAxis, p.heading), one),
      );
      const segments = [];
      for (const line of model.cables) {
        for (let i = 1; i < line.length; i++) segments.push(line[i - 1], line[i]);
      }
      scene.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(segments),
          new THREE.LineBasicMaterial({ color: CABLE }),
        ),
      );
      // Carriers: one instanced mesh per model, moved every frame.
      const groups = new Map();
      for (const c of model.carriers) {
        if (!groups.has(c.model)) groups.set(c.model, []);
        groups.get(c.model).push(c);
      }
      for (const [key, carriers] of groups) {
        const mesh = new THREE.InstancedMesh(models.get(key), material(), carriers.length);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(mesh);
        moving.push({ mesh, carriers });
      }
      this.place(0);
    },
    place(seconds) {
      const position = new THREE.Vector3();
      const matrix = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const yAxis = new THREE.Vector3(0, 1, 0);
      const one = new THREE.Vector3(1, 1, 1);
      for (const { mesh, carriers } of moving) {
        carriers.forEach((c, i) => {
          const d = (c.offset + seconds * c.speed) % c.loop.length;
          const heading = c.loop.sample(d, position);
          mesh.setMatrixAt(i, matrix.compose(position, q.setFromAxisAngle(yAxis, heading), one));
        });
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    render(_, args) {
      if (animate.on) this.place(performance.now() / 1000);
      camera.projectionMatrix = new THREE.Matrix4()
        .fromArray(args.defaultProjectionData.mainMatrix)
        .multiply(transform);
      renderer.resetState();
      renderer.render(scene, camera);
      if (animate.on) map.triggerRepaint();
    },
    onRemove() {
      moving = [];
      renderer?.dispose();
    },
  };
  return layer;
}

// Turning a model, as model viewers do (three.js's OrbitControls, <model-viewer>, Sketchfab), in
// place of the map's gestures: drag to orbit around the middle of the view (sideways turns it,
// up and down tilts it), right-drag or Shift-drag to move it, the wheel or a pinch to zoom.
// On a touch screen one finger orbits and two move, zoom and twist it. Double-click and the
// keyboard stay the map's.
function orbitControls(map) {
  map.dragPan.disable();
  map.dragRotate.disable();
  map.touchZoomRotate.disable();
  map.touchPitch.disable();
  const target = map.getCanvasContainer();
  target.style.cursor = "grab";
  target.style.touchAction = "none";
  target.addEventListener("contextmenu", (e) => e.preventDefault());
  const pointers = new Map();
  /** @type {{ kind: "orbit", x: number, y: number } | { kind: "pan", x: number, y: number } | { kind: "touch", x: number, y: number, distance: number, angle: number, zoom: number, bearing: number } | null} */
  let gesture = null;
  // Moving keeps the ground under the pointer under it, as grabbing it would; not by screen
  // pixels, which near the horizon of a tilted view are kilometres.
  const box = () => target.getBoundingClientRect();
  const grab = (fromX, fromY, toX, toY) => {
    const { left, top } = box();
    const from = map.unproject([fromX - left, fromY - top]);
    const to = map.unproject([toX - left, toY - top]);
    if (!from || !to) return;
    const center = map.getCenter();
    map.jumpTo({ center: [center.lng + from.lng - to.lng, center.lat + from.lat - to.lat] });
  };
  const centroid = () => {
    const all = [...pointers.values()];
    return [all.reduce((a, p) => a + p.x, 0) / all.length, all.reduce((a, p) => a + p.y, 0) / all.length];
  };
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { distance: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  const start = (e) => {
    const touches = [...pointers.values()].filter((p) => p.touch).length;
    if (touches >= 2) {
      const [x, y] = centroid();
      gesture = { kind: "touch", x, y, ...spread(), zoom: map.getZoom(), bearing: map.getBearing() };
    } else {
      const move = e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey || e.metaKey;
      gesture = { kind: move ? "pan" : "orbit", x: e.clientX, y: e.clientY };
    }
    target.style.cursor = "grabbing";
  };
  target.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".maplibregl-ctrl, .maplibregl-popup")) return;
    target.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" });
    map.stop();
    start(e);
  });
  target.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId) || !gesture) return;
    pointers.set(e.pointerId, { ...pointers.get(e.pointerId), x: e.clientX, y: e.clientY });
    if (gesture.kind === "orbit") {
      const dx = e.clientX - gesture.x;
      const dy = e.clientY - gesture.y;
      map.jumpTo({
        bearing: map.getBearing() - dx * 0.35,
        pitch: Math.min(map.getMaxPitch(), Math.max(0, map.getPitch() - dy * 0.3)),
      });
    } else if (gesture.kind === "pan") {
      grab(gesture.x, gesture.y, e.clientX, e.clientY);
    } else {
      const [x, y] = centroid();
      const { distance, angle } = spread();
      grab(gesture.x, gesture.y, x, y);
      map.jumpTo({
        zoom: gesture.zoom + Math.log2(distance / gesture.distance),
        bearing: gesture.bearing - ((angle - gesture.angle) * 180) / Math.PI,
      });
      gesture.x = x;
      gesture.y = y;
      return;
    }
    gesture.x = e.clientX;
    gesture.y = e.clientY;
  });
  const end = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    gesture = null;
    target.style.cursor = "grab";
    // A finger lifted from two: the other carries on orbiting from where it is.
    const rest = [...pointers.values()][0];
    if (rest) gesture = { kind: "orbit", x: rest.x, y: rest.y };
  };
  target.addEventListener("pointerup", end);
  target.addEventListener("pointercancel", end);
}

/** The names over the engine's land that are written (places', lifts', slopes'), as last chosen in this browser. */
const NAME_LAYERS = "liftradar.names";
/** @returns {import("../../types/viewer").LabelLayers} */
function nameLayers() {
  const all = { places: true, lifts: true, pistes: true };
  try {
    return { ...all, ...JSON.parse(localStorage.getItem(NAME_LAYERS) ?? "{}") };
  } catch {
    return all;
  }
}
/** @param {import("../../types/viewer").LabelLayers} layers */
function keepNameLayers(layers) {
  try {
    localStorage.setItem(NAME_LAYERS, JSON.stringify(layers));
  } catch {
    // Private mode, or storage off: the choice lasts till the page goes.
  }
}

/** A lift's mark before its name over the land: a small gondola, as the app's logo has it (sized here too, not only by the page's CSS). */
const LIFT_MARK =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M2 6 L22 3"/><path d="M12 4.5 V8"/><rect x="6.5" y="8" width="11" height="12" rx="2.5"/><path d="M9.3 10.8 H14.7 V14.2 H9.3 Z" fill="currentColor" stroke="none"/></svg>';

/** The settings button's mark: a gear. */
const GEAR =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';

/**
 * A name over the engine's land: a place's in a pale pill (larger for a village or bigger), a lift's
 * after a small gondola, a slope's after a dot in its colour on the signs.
 * @param {import("../../types/viewer").MapLabel} label
 */
function nameOverLand({ kind, name, x, y, major, colour }) {
  const style = `left:${x}px;top:${y}px`;
  if (kind === "lift") {
    const node = el("span", { class: "lift", style }, name);
    node.insertAdjacentHTML("afterbegin", LIFT_MARK);
    return node;
  }
  if (kind === "piste")
    return el("span", { class: "piste", style }, el("i", { class: `dot ${colour ?? "black"}` }), name);
  return el("span", { class: major ? "major" : "", style }, name);
}

/**
 * What the engine reads each lift's status from (a ball over each station: green, red, or in preparation green
 * pulsing, its chairs edging back and forth), as the apps pass it:
 * the details files of the resort and of its linked area's members, as text (a resort without one left out), and
 * which of them are closed, whose lifts are all closed and stand still. The files failing leave it without either.
 * @param {string} key
 * @param {Index} index
 * @returns {Promise<{ details: string[], closed: string[] }>}
 */
async function liftStatus(key, index) {
  try {
    const resort = await (await fetch(`/json/${key}.json`)).json();
    const members = resort.linked_area ? ((await loadGroups())[resort.linked_area]?.members ?? []) : [];
    const keys = [...new Set([key, ...members])];
    const texts = await Promise.all(
      keys.map(async (k) => {
        const response = await fetch(`/json/${k}.details.json`);
        return response.ok ? await response.text() : null;
      }),
    );
    const closed = new Set(index.resorts.filter((r) => r.status === "closed").map(resortKey));
    return { details: texts.filter((text) => text !== null), closed: keys.filter((k) => closed.has(k)) };
  } catch {
    return { details: [], closed: [] };
  }
}

/**
 * The resort drawn by the engine in `section`, once it's ready: the version /engine.json pins, from
 * /engine/<tag>/ (scripts/engine.mjs), its ski tiles from this site. Null without WebGPU, or when the
 * engine isn't there or can't draw the resort: the diorama instead.
 * @param {HTMLElement} section
 * @param {string} key
 * @param {Index} index
 * @returns {Promise<import("../../types/viewer").MountedResort | null>}
 */
async function mountEngine(section, key, index) {
  try {
    const status = liftStatus(key, index);
    const pin = await (await fetch("/engine.json")).json();
    /** @type {typeof import("../../types/viewer")} */
    const viewer = await import(`/engine/${pin.tag}/viewer.js`);
    if (!(await viewer.supported())) return null;
    const canvas = el("canvas", { class: "engine" });
    section.append(canvas);
    // The names over the land (places', and lifts' and slopes' as chosen), where the engine says.
    const names = el("div", { class: "names", "aria-hidden": "true" });
    section.append(names);
    // A card at a clicked lift or piste; a click on neither, or Escape, closes it.
    const card = el("div", { class: "pick", hidden: "" });
    section.append(card);
    let closed = true;
    // Closing the card unmarks what was picked too (its cables amber, its slope in full colour).
    const close = () => {
      closed = true;
      card.setAttribute("hidden", "");
      view?.unpick();
    };
    /** @param {{ x: number, y: number }} at */
    const place = ({ x, y }) => {
      closed = false;
      card.removeAttribute("hidden");
      const [w, h] = [section.clientWidth, section.clientHeight];
      card.style.left = `${Math.max(8, Math.min(x + 12, w - card.offsetWidth - 8))}px`;
      card.style.top = `${Math.max(8, Math.min(y + 12, h - card.offsetHeight - 8))}px`;
    };
    document.addEventListener("keydown", (event) => event.key === "Escape" && close());
    // + and − and a compass, as the other maps have them (MapLibre's own look, from its CSS).
    const button = (kind, label, onClick) => {
      const node = el(
        "button",
        { type: "button", class: `maplibregl-ctrl-${kind}`, title: label, "aria-label": label },
        el("span", { class: "maplibregl-ctrl-icon", "aria-hidden": "true" }),
      );
      node.addEventListener("click", onClick);
      return node;
    };
    /** @type {import("../../types/viewer").MountedResort | null} */
    let view = null;
    const compass = button("compass", t("Face north"), () => view?.faceNorth());
    const needle = /** @type {HTMLElement} */ (compass.firstElementChild);
    section.append(
      el(
        "div",
        { class: "maplibregl-ctrl-top-left" },
        el(
          "div",
          { class: "maplibregl-ctrl maplibregl-ctrl-group" },
          button("zoom-in", t("Zoom in"), () => view?.zoom(1.6)),
          button("zoom-out", t("Zoom out"), () => view?.zoom(1 / 1.6)),
          compass,
        ),
      ),
    );
    const { details, closed: closedResorts } = await status;
    return await new Promise((resolve) => {
      const mounted = viewer.mountResort(canvas, {
        resort: key,
        details,
        closed: closedResorts,
        // The ski tiles' site (SKI_URL in data.js): tiles.liftradar.eu, or this one locally.
        base: new URL(SKI_URL, location.href).origin,
        onInfo: (info) => {
          engineTowns = info.towns;
          engineDaylight = info.daylight;
        },
        labels: nameLayers(),
        onLabels: (labels) => names.replaceChildren(...labels.map(nameOverLand)),
        onPick: (picked) => {
          if (!picked) return close();
          card.replaceChildren(...pickedCard(picked));
          place(picked);
        },
        // It stays by what was picked as the map moves, and hides while that's out of view.
        // The compass's needle points north as the camera turns.
        onTurn: (yaw) => {
          needle.style.transform = `rotate(${yaw}rad)`;
        },
        onPickMove: (at) => {
          if (closed) return;
          if (at) place(at);
          else card.setAttribute("hidden", "");
        },
        onStatus: (status) => {
          if (status === "ready") {
            view = mounted;
            resolve(mounted);
          } else if (typeof status === "object") {
            console.warn("3D engine:", status.error);
            mounted.destroy();
            canvas.remove();
            section.querySelector(".maplibregl-ctrl-top-left")?.remove();
            resolve(null);
          }
        },
      });
    });
  } catch (error) {
    console.warn("3D engine:", error);
    return null;
  }
}

/**
 * What the engine says was clicked, as a small card at the click: a lift's name, type and number,
 * seats, capacity, length and climb; a piste's name or number, difficulty and length.
 * @param {import("../../types/viewer").Picked} picked
 */
function pickedCard(picked) {
  const number = (n) => Math.round(n).toLocaleString(LANG);
  const length = (m) =>
    m >= 1000 ? `${(m / 1000).toLocaleString(LANG, { maximumFractionDigits: 1 })} km` : `${number(m)} m`;
  if (picked.kind === "lift") {
    const kind = [SKI_LIFT_TYPES[picked.type ?? ""] ?? t("Lift"), picked.ref, picked.tunnel ? t("in a tunnel") : ""]
      .filter(Boolean)
      .join(" · ");
    const facts = [
      picked.seats ? t("{n} seats", { n: picked.seats }) : "",
      picked.capacity ? t("{n} people/h", { n: number(picked.capacity) }) : "",
      length(picked.lengthM) + (picked.riseM ? `, ↑ ${number(picked.riseM)} m` : ""),
    ].filter(Boolean);
    return [
      el("b", {}, picked.name || kind),
      picked.name ? el("div", {}, kind) : "",
      el("div", { class: "sub" }, facts.join(" · ")),
    ];
  }
  const title = picked.name || [t("Piste"), picked.ref].filter(Boolean).join(" ");
  const kind = [picked.name ? picked.ref : "", SKI_DIFFICULTIES[picked.difficulty ?? ""]].filter(Boolean).join(" · ");
  return [
    el("b", {}, el("span", { class: `dot ${picked.colour}` }), title),
    kind ? el("div", {}, kind) : "",
    picked.lengthM ? el("div", { class: "sub" }, length(picked.lengthM)) : "",
  ];
}

/** Whether the engine drew the villages and roads round the resort (OpenFreeMap's), for their credit. */
let engineTowns = false;
/** The local hours between which the sun is up at the resort today, as the engine says. */
let engineDaylight = [8, 16];
/** The sun's hour the engine's view starts at (its look's): half past eleven. */
const SUN_HOUR = 11.5;

/** An hour of the day (11.5) as the clock has it: 11:30. @param {number} hour */
const clock = (hour) => `${Math.floor(hour)}:${String(Math.round((hour % 1) * 60)).padStart(2, "0")}`;

/**
 * A slider for where the sun is over the engine's view, by the hour today: from sunrise to sunset there.
 * @param {import("../../types/viewer").MountedResort} engine
 */
function sunSlider(engine) {
  const [from, to] = engineDaylight;
  const start = Math.min(to, Math.max(from, SUN_HOUR));
  if (start !== SUN_HOUR) engine.setHour(start);
  const time = el("output", {}, clock(start));
  const input = el("input", { type: "range", min: String(from), max: String(to), step: "0.25", value: String(start) });
  input.setAttribute("aria-label", t("Sun"));
  input.addEventListener("input", () => {
    const hour = Number(input.value);
    engine.setHour(hour);
    time.textContent = clock(hour);
  });
  return el("div", { class: "sun" }, el("div", { class: "sun-row" }, el("span", {}, t("Sun")), time), input);
}

/** Where the engine's view comes from: its terrain, the ski data, and the villages and roads when it drew them. */
function engineCredits() {
  const link = (href, text) => el("a", { href }, text);
  return el(
    "div",
    { class: "maplibregl-ctrl-attrib-inner" },
    t("Terrain"),
    ": ",
    link("https://registry.opendata.aws/terrain-tiles/", "Terrain Tiles"),
    " (Mapzen) · ",
    t("Pistes and lifts"),
    ": ",
    link("https://openskimap.org", "OpenSkiData"),
    " (ODbL, © ",
    link("https://www.openstreetmap.org/copyright", "OpenStreetMap"),
    " ",
    t("contributors"),
    ")",
    ...(engineTowns
      ? [
          " · ",
          t("Villages and roads"),
          ": ",
          link("https://openfreemap.org", "OpenFreeMap"),
          " (© ",
          link("https://www.openmaptiles.org", "OpenMapTiles"),
          ", © ",
          link("https://www.openstreetmap.org/copyright", "OpenStreetMap"),
          ")",
        ]
      : []),
  );
}

/**
 * The engine's sources at the map's foot on the right, as MapLibre's compact attribution on the other maps
 * (and the apps' 3D view): written out once the view is drawn, folded into its "i" once the map is moved
 * (a drag or the wheel), opened again by a click on it.
 * @param {HTMLElement} section
 */
function engineCreditsControl(section) {
  const credits = el(
    "details",
    { class: "maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact maplibregl-compact-show", open: "" },
    el("summary", {
      class: "maplibregl-ctrl-attrib-button",
      title: t("Map data sources"),
      "aria-label": t("Map data sources"),
    }),
    engineCredits(),
  );
  credits.addEventListener("toggle", () => credits.classList.toggle("maplibregl-compact-show", credits.open));
  const fold = () => {
    credits.open = false;
    credits.classList.remove("maplibregl-compact-show");
    stop();
  };
  /** @type {{ x: number, y: number } | null} */
  let down = null;
  /** @param {PointerEvent} event */
  const press = (event) => {
    down = { x: event.clientX, y: event.clientY };
  };
  /** @param {PointerEvent} event */
  const drag = (event) => {
    if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) fold();
  };
  const lift = () => {
    down = null;
  };
  const canvas = section.querySelector("canvas.engine");
  const stop = () => {
    canvas?.removeEventListener("pointerdown", press);
    canvas?.removeEventListener("pointermove", drag);
    canvas?.removeEventListener("pointerup", lift);
    canvas?.removeEventListener("wheel", fold);
  };
  canvas?.addEventListener("pointerdown", press);
  canvas?.addEventListener("pointermove", drag);
  canvas?.addEventListener("pointerup", lift);
  canvas?.addEventListener("wheel", fold, { passive: true });
  return el("div", { class: "maplibregl-ctrl-bottom-right engine-credits" }, credits);
}

// The gondolas over the map till the resort is drawn (by the engine, or the diorama once it's idle).
const sceneLoader = liftLoader();

async function show() {
  if (!KEY) {
    showInfo(el("p", {}, t("Open a resort from the map, then its 3D map.")), el("a", { href: "map.html" }, t("Map")));
    return;
  }
  const section = /** @type {HTMLElement} */ (document.getElementById("map"));
  section.append(sceneLoader);
  const [index, ski] = await Promise.all([loadIndex(), loadSki()]);
  const r = index.resorts.find((x) => resortKey(x) === KEY);
  if (!r || !ski) throw new Error(KEY);
  const area = ski.resorts.get(KEY);
  const center = skiPoint(r, ski);
  const bounds = area ? geometryBounds(area.geometry) : new maplibregl.LngLatBounds(center, center);
  // A margin for the lifts that leave the outline, and the neighbours around it.
  const sw = bounds.getSouthWest();
  const ne = bounds.getNorthEast();
  const margin = new maplibregl.LngLatBounds([sw.lng - 0.03, sw.lat - 0.02], [ne.lng + 0.03, ne.lat + 0.02]);
  const { lifts, tunnels: allTunnels } = await liftsIn(ski, margin);
  const own = lifts.filter((l) => l.lr === KEY);

  document.getElementById("updated").textContent = updatedText(index);
  document.getElementById("title").textContent = r.name;
  document.title = `${r.name} – ${t("3D map")} – LiftRadar`;
  canonicalTo(resortPage(r));
  const status = statusKey(r);
  const summary = () =>
    el(
      "div",
      {},
      el(
        "span",
        { class: "status-pill", style: `--c:${cssColor(STATUS_COLORS[status].slice(4, -1))}` },
        STATUS_LABELS[status],
      ),
      " ",
      el("span", { class: "where" }, [r.region, countryName(r.country)].filter(Boolean).join(" · ")),
    );
  const liftCount = () => el("p", {}, t("Lifts"), ": ", pair(r.lifts?.open, r.lifts?.total));
  const links = () => el("div", { class: "links" }, el("a", { href: resortPage(r) }, t("Resort page")));
  const engine = await mountEngine(section, KEY, index);
  if (engine) {
    sceneLoader.remove();
    // The map's settings, behind one button by the resort's panel (under the map's buttons on a small
    // screen): which names are written over the land, as pills that turn each on and off (each layer shows
    // by the zoom: the places' from afar, every lift's closer, every slope's closer still; the choice kept
    // in this browser), and the sun's hour.
    const layers = nameLayers();
    /** @param {keyof import("../../types/viewer").LabelLayers} key @param {string} label */
    const layer = (key, label) => {
      const pill = el("button", { type: "button", "aria-pressed": String(layers[key]) }, label);
      pill.addEventListener("click", () => {
        layers[key] = !layers[key];
        pill.setAttribute("aria-pressed", String(layers[key]));
        keepNameLayers(layers);
        engine.setLabels({ ...layers });
      });
      return pill;
    };
    const lifts = layer("lifts", t("Lifts"));
    lifts.insertAdjacentHTML("afterbegin", LIFT_MARK);
    const toggle = el(
      "button",
      { type: "button", class: "settings-toggle", "aria-expanded": "false", "aria-label": t("Settings") },
      el("span", {}, t("Settings")),
    );
    toggle.insertAdjacentHTML("afterbegin", GEAR);
    const settings = el(
      "div",
      { class: "map-settings" },
      toggle,
      el(
        "div",
        { class: "settings-menu" },
        el("h2", {}, t("Names on the map")),
        el(
          "div",
          { class: "name-layers", role: "group", "aria-label": t("Names on the map") },
          layer("places", t("Places")),
          lifts,
          layer("pistes", t("Slopes")),
        ),
        sunSlider(engine),
      ),
    );
    /** @param {boolean} open */
    const unfold = (open) => {
      settings.classList.toggle("open", open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    toggle.addEventListener("click", () => unfold(!settings.classList.contains("open")));
    document.addEventListener("pointerdown", (event) => {
      if (!settings.contains(/** @type {Node} */ (event.target))) unfold(false);
    });
    document.addEventListener("keydown", (event) => event.key === "Escape" && unfold(false));
    section.append(settings);
    // Beside the resort's panel, however wide it is as it opens and closes.
    const panel = document.getElementById("panel");
    if (panel) {
      const beside = () => settings.style.setProperty("--beside", `${panel.offsetWidth}px`);
      new ResizeObserver(beside).observe(panel);
      beside();
    }
    showInfo(
      summary(),
      liftCount(),
      // How to move it: with a mouse, or (where the screen is touched: pointer coarse, 3d.html) with fingers.
      el(
        "p",
        { class: "hint mouse" },
        t("Drag to move it, right-drag (or with Ctrl) to turn and tilt it, scroll to zoom."),
      ),
      el("p", { class: "hint touch" }, t("One finger moves it, two zoom, turn and tilt it.")),
      links(),
    );
    section.append(engineCreditsControl(section));
    return;
  }
  const animate = el("input", { type: "checkbox", checked: "" });
  const reset = el("button", { type: "button", class: "reset" }, t("Back to the start view"));
  showInfo(
    summary(),
    liftCount(),
    el(
      "p",
      { class: "hint" },
      t(
        "Drag to turn the model; right-drag or Shift-drag to move it; scroll or pinch to zoom. On a phone: one finger turns it, two move and zoom it.",
      ),
    ),
    el("label", {}, animate, t("Moving lifts")),
    reset,
    links(),
  );

  // Centred on the area (or the lifts), not on the resort's point at its bottom station.
  const extent = new maplibregl.LngLatBounds();
  if (area) extent.extend(bounds);
  for (const lift of own.length ? own : lifts) for (const c of lift.c) extent.extend([c[0], c[1]]);
  if (extent.isEmpty()) extent.extend(center);
  const middle = extent.getCenter().toArray();
  // The diorama's box: the area with a margin, its base well under the lowest station.
  const padLon = Math.max(0.008, (extent.getEast() - extent.getWest()) * 0.12);
  const padLat = Math.max(0.006, (extent.getNorth() - extent.getSouth()) * 0.12);
  const box = [
    extent.getWest() - padLon,
    extent.getSouth() - padLat,
    extent.getEast() + padLon,
    extent.getNorth() + padLat,
  ];
  const inBox = ([lon, lat]) => lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3];
  // Only this resort's lifts and pistes: the neighbours' would stand on the edge, or in the air.
  const shown = lifts.filter((lift) => lift.lr === KEY && lift.c.every(inBox));
  const lowest = Math.min(...shown.flatMap((lift) => lift.c.map((c) => c[2] ?? Infinity)));
  registerDiorama(box, Math.max(0, (Number.isFinite(lowest) ? lowest : 1000) - 400));
  const tunnels = allTunnels.filter((run) => run.lr === KEY && run.c.every(inBox));
  const elevation = groundAlong([...shown, ...tunnels]);
  const corners = [
    [box[0], box[1]],
    [box[2], box[1]],
    [box[2], box[3]],
    [box[0], box[3]],
  ];
  const view = startView(corners, own.length ? own : shown, middle);
  const map = await baseMap("map", { ...view, hash: "view" }, { dem: "diorama" });
  orbitControls(map);
  map.addControl(new maplibregl.NavigationControl({ showZoom: false, visualizePitch: true }), "top-left");
  reset.addEventListener("click", () => map.flyTo({ ...view, duration: 1200 }));
  map.addSource("terrain", { type: "raster-dem", encoding: "terrarium", ...DEMS.diorama });
  map.setTerrain({ source: "terrain", exaggeration: 1 });
  const dark = darkMode();
  // Sky, base and the walls the cut leaves all in the page's background, so the box floats on it.
  const background = cssColor("--bg");
  map.setSky({
    "sky-color": background,
    "horizon-color": background,
    "fog-color": background,
    "sky-horizon-blend": 0,
    "horizon-fog-blend": 0,
    "fog-ground-blend": 1,
  });
  // The visible box is a little inside the cut, so the terrain's slope down to the base (one
  // cell of its mesh) is in the background colour too.
  const insetLat = 150 / 111_320;
  const insetLon = insetLat / Math.cos((middle[1] * Math.PI) / 180);
  const ring = [
    [box[0] + insetLon, box[1] + insetLat],
    [box[2] - insetLon, box[1] + insetLat],
    [box[2] - insetLon, box[3] - insetLat],
    [box[0] + insetLon, box[3] - insetLat],
    [box[0] + insetLon, box[1] + insetLat],
  ];
  const world = [
    [-180, -85],
    [180, -85],
    [180, 85],
    [-180, 85],
    [-180, -85],
  ];
  map.addSource("outside", {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [world, [...ring].reverse()] } },
  });
  map.addLayer(
    { id: "outside", type: "fill", source: "outside", paint: { "fill-color": background } },
    firstLabel(map),
  );
  /** @type {Expression} */
  const within = ["within", { type: "Polygon", coordinates: [ring] }];
  for (const layer of map.getStyle().layers) {
    if (layer.type === "symbol" && layer.source === "openmaptiles" && layer.id !== "peaks") {
      map.setLayoutProperty(layer.id, "visibility", "none");
    }
  }
  map.setFilter("peaks", within);
  map.addLayer({
    id: "places",
    type: "symbol",
    source: "openmaptiles",
    "source-layer": "place",
    filter: ["all", ["in", ["get", "class"], ["literal", ["city", "town", "village", "hamlet"]]], within],
    layout: {
      "text-field": ["coalesce", ["get", LANG === "en" ? "name_en" : `name:${LANG}`], ["get", "name"]],
      "text-font": MAP_FONT,
      "text-size": 12,
    },
    paint: {
      "text-color": dark ? "#ddd" : "#333",
      "text-halo-color": dark ? "#2e3850" : "#fff",
      "text-halo-width": 1.2,
    },
  });
  if (area) {
    map.addSource("area", { type: "geojson", data: area });
    map.addLayer(
      {
        id: "area",
        type: "line",
        source: "area",
        paint: { "line-color": cssColor("--boundary"), "line-width": 2, "line-dasharray": [3, 2] },
      },
      firstLabel(map),
    );
  }
  addPistes(map, ski, { highlight: KEY, names: new Map([[KEY, r.name]]) });
  // The lifts the models draw aren't also lines on the ground; nothing outside the box.
  /** @type {Expression} */
  const ground = ["!", ["in", ["get", "type"], ["literal", AERIAL]]];
  // Every line and dot of the ski style (assets/ski-style.json), the open ones' edges included.
  const skiLines = map
    .getStyle()
    .layers.filter(
      (l) => "source" in l && ["ski-runs", "ski-lifts", "ski-stations"].includes(l.source) && l.id !== "ski-run-areas",
    )
    .map((l) => l.id);
  for (const id of skiLines) {
    // The style's filters are expressions.
    const filter = /** @type {Expression | undefined} */ (map.getFilter(id));
    const lift = map.getLayer(id)?.source !== "ski-runs";
    /** @type {Expression} */
    const mine = ["all", ["==", ["get", "lr"], KEY], within];
    /** @type {Expression} */
    const extra = lift && id !== "ski-lift-names" ? ["all", ground, mine] : mine;
    map.setFilter(id, filter ? ["all", filter, extra] : extra);
  }
  // Pistes drawn as areas: "within" only takes points and lines, so by resort alone.
  map.setFilter("ski-run-areas", [
    "all",
    /** @type {Expression} */ (map.getFilter("ski-run-areas")),
    ["==", ["get", "lr"], KEY],
  ]);
  const layer = liftLayer(map, shown, middle, await elevation, tunnels);
  map.addLayer(layer, firstLabel(map));
  animate.addEventListener("change", () => {
    layer.animate.on = animate.checked;
    map.triggerRepaint();
  });
  map.once("idle", () => sceneLoader.remove());
}

show().catch((error) => {
  sceneLoader.remove();
  showInfo(el("p", {}, t("The map could not load."), ` (${error.message})`));
});

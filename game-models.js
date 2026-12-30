import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { bakeOcclusion, surfaceMaterial } from "./game-graphics.js";

const WHITE = 0xf6f3ee;
const GLASS = 0x17324f;
const RED = 0xc4333a;
const ORANGE = 0xff8a3d;
const NAVY = 0x1d2440;
const DARK = 0x2a1a30;
const METAL = 0xc9ced6;
const WOOD = 0xc08a56;

/* ---------- Building blocks ---------- */

/*
 * A part is a geometry with its color and ambient occlusion baked into the vertices.
 * Parts that share a material are merged into one mesh, so detail costs few draw calls.
 */
function part(geometry, color, x = 0, y = 0, z = 0) {
  const result = geometry.index ? geometry.toNonIndexed() : geometry;
  bakeOcclusion(result);
  const tint = new THREE.Color(color);
  const colors = result.attributes.color;
  for (let i = 0; i < colors.count; i++) {
    colors.setXYZ(i, colors.getX(i) * tint.r, colors.getY(i) * tint.g, colors.getZ(i) * tint.b);
  }
  result.translate(x, y, z);
  return result;
}

const box = (width, height, depth) => new THREE.BoxGeometry(width, height, depth);
const cylinder = (top, bottom, height, segments = 12) => new THREE.CylinderGeometry(top, bottom, height, segments);

function mergedMesh(parts, surface) {
  const mesh = new THREE.Mesh(mergeGeometries(parts), surfaceMaterial(surface, 0xffffff));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* Maps a texture across the ground plane so it tiles evenly on any island shape. */
function planarUVs(geometry, scale) {
  const { position, uv } = geometry.attributes;
  for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) * scale, position.getZ(i) * scale);
  return geometry;
}

/* Pushes vertices in or out. Vertices at the same position move together, so no cracks open. */
function roughen(geometry, amount, seed) {
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const noise = Math.sin(Math.round(x * 100) * 0.129898 + Math.round(y * 100) * 0.78233 + Math.round(z * 100) * 0.37719 + seed) * 43758.5453;
    const scale = 1 + (noise - Math.floor(noise) - 0.5) * amount;
    position.setXYZ(i, x * scale, y * scale, z * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/* ---------- Cruise ship ---------- */

/* Each station is [z, half width, deck height]. The bow points toward negative z. */
const HULL_STATIONS = [
  [8, 1.9, 1.7], [7.2, 2.4, 1.7], [4, 2.7, 1.7], [0, 2.75, 1.7], [-3.5, 2.6, 1.7],
  [-6, 2.05, 1.85], [-8, 1.3, 2.05], [-9.4, 0.55, 2.2], [-10.2, 0.02, 2.3],
];
/* Each level is [height, width factor]. The top level follows the deck height. */
const HULL_LEVELS = [[-0.9, 0.45], [-0.5, 0.82], [0.15, 0.93], [0.42, 0.95], [null, 1]];
const HULL_BANDS = [RED, RED, NAVY, WHITE];

function quadsGeometry(quads) {
  const positions = quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flat());
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geometry.computeVertexNormals();
  return geometry;
}

function hullPoint([z, halfWidth, deck], [height, factor], side) {
  return [side * halfWidth * factor, height ?? deck, z];
}

function hullParts() {
  const parts = HULL_BANDS.map((color, band) => {
    const lower = HULL_LEVELS[band];
    const upper = HULL_LEVELS[band + 1];
    const quads = [];
    for (let s = 0; s < HULL_STATIONS.length - 1; s++) {
      const aft = HULL_STATIONS[s];
      const fore = HULL_STATIONS[s + 1];
      quads.push([hullPoint(aft, lower, 1), hullPoint(fore, lower, 1), hullPoint(fore, upper, 1), hullPoint(aft, upper, 1)]);
      quads.push([hullPoint(fore, lower, -1), hullPoint(aft, lower, -1), hullPoint(aft, upper, -1), hullPoint(fore, upper, -1)]);
    }
    const stern = HULL_STATIONS[0];
    quads.push([hullPoint(stern, lower, -1), hullPoint(stern, lower, 1), hullPoint(stern, upper, 1), hullPoint(stern, upper, -1)]);
    return part(quadsGeometry(quads), color);
  });

  const deck = [];
  const top = HULL_LEVELS[HULL_LEVELS.length - 1];
  for (let s = 0; s < HULL_STATIONS.length - 1; s++) {
    const aft = HULL_STATIONS[s];
    const fore = HULL_STATIONS[s + 1];
    deck.push([hullPoint(aft, top, -1), hullPoint(aft, top, 1), hullPoint(fore, top, 1), hullPoint(fore, top, -1)]);
  }
  parts.push(part(quadsGeometry(deck), WOOD));
  return parts;
}

/* A deck slab with a rounded front, seen from above. */
function deckSlab(halfWidth, front, back, height) {
  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth, -back);
  shape.lineTo(halfWidth, -back);
  shape.lineTo(halfWidth, -front - halfWidth);
  shape.quadraticCurveTo(halfWidth, -front, 0, -front);
  shape.quadraticCurveTo(-halfWidth, -front, -halfWidth, -front - halfWidth);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 6 });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function cabinParts() {
  const parts = [];
  /* [half width, front z, back z, base height] */
  const tiers = [[2.15, -5.4, 6.2, 1.7], [1.85, -4.4, 5.6, 2.85], [1.5, -3.2, 4.8, 4]];
  for (const [halfWidth, front, back, base] of tiers) {
    parts.push(part(deckSlab(halfWidth, front, back, 1), WHITE, 0, base, 0));
    parts.push(part(deckSlab(halfWidth + 0.02, front - 0.02, back - 0.5, 0.4), GLASS, 0, base + 0.35, 0));
    parts.push(part(deckSlab(halfWidth + 0.2, front - 0.2, back + 0.35, 0.15), WHITE, 0, base + 1, 0));
    for (let z = front + halfWidth + 0.5; z < back - 0.6; z += 0.9) {
      for (const side of [-1, 1]) parts.push(part(box(0.08, 0.42, 0.14), WHITE, side * (halfWidth + 0.03), base + 0.55, z));
    }
    for (const side of [-1, 1]) {
      parts.push(part(box(0.05, 0.05, back - front - halfWidth), METAL, side * (halfWidth + 0.15), base + 1.55, (back + front + halfWidth) / 2));
      for (let z = front + halfWidth; z <= back; z += 1.2) {
        parts.push(part(box(0.05, 0.45, 0.05), METAL, side * (halfWidth + 0.15), base + 1.35, z));
      }
    }
  }
  /* Bridge wings. */
  parts.push(part(box(4.6, 0.6, 1.1), WHITE, 0, 5.45, -1.9));
  parts.push(part(box(4.64, 0.25, 1.14), GLASS, 0, 5.5, -1.9));
  parts.push(part(box(4.8, 0.12, 1.3), WHITE, 0, 5.8, -1.9));
  return parts;
}

function fittingParts() {
  const parts = [];
  for (const z of [1.2, 3.6]) {
    const funnel = (geometry, color, y) => part(geometry.translate(0, y, 0).rotateX(0.18), color, 0, 5.1, z);
    parts.push(funnel(cylinder(0.62, 0.8, 1.9, 16), ORANGE, 0.95));
    parts.push(funnel(cylinder(0.65, 0.66, 0.22, 16), WHITE, 1.45));
    parts.push(funnel(cylinder(0.66, 0.66, 0.45, 16), DARK, 2.1));
  }
  for (const side of [-1, 1]) {
    for (const z of [-1.6, 1.3, 4.2]) {
      const hull = new THREE.CapsuleGeometry(0.36, 1.4, 4, 10).rotateX(Math.PI / 2).scale(1, 0.85, 1);
      parts.push(part(hull, ORANGE, side * 2.32, 3.15, z));
      parts.push(part(box(0.56, 0.12, 1.6), WHITE, side * 2.32, 3.45, z));
    }
    for (let z = -5; z < 7; z += 0.85) {
      parts.push(part(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 8).rotateZ(Math.PI / 2), GLASS, side * 2.68, 1.1, z));
    }
    /* Bow railing follows the hull outline. */
    for (let s = 4; s < HULL_STATIONS.length - 1; s++) {
      const [z, halfWidth, deck] = HULL_STATIONS[s];
      const [nextZ, nextHalfWidth, nextDeck] = HULL_STATIONS[s + 1];
      const start = new THREE.Vector3(side * halfWidth, deck + 0.5, z);
      const end = new THREE.Vector3(side * nextHalfWidth, nextDeck + 0.5, nextZ);
      const rail = box(0.06, 0.06, start.distanceTo(end));
      rail.lookAt(end.clone().sub(start));
      const middle = start.clone().add(end).multiplyScalar(0.5);
      parts.push(part(rail, METAL, middle.x, middle.y, middle.z));
      parts.push(part(box(0.06, 0.5, 0.06), METAL, side * halfWidth, deck + 0.25, z));
    }
  }
  /* Mast, radar, swimming pool and bow anchor winch. */
  parts.push(part(cylinder(0.05, 0.1, 2.4, 6), METAL, 0, 7, -1.9));
  parts.push(part(box(1.5, 0.12, 0.2), WHITE, 0, 7.4, -1.9));
  parts.push(part(new THREE.SphereGeometry(0.28, 10, 8), WHITE, 0, 6.15, -1.9));
  parts.push(part(box(2.6, 0.16, 1.3), WHITE, 0, 1.78, 7));
  parts.push(part(box(2.3, 0.18, 1), 0x33c6d8, 0, 1.79, 7));
  parts.push(part(cylinder(0.3, 0.35, 0.35, 10), DARK, 0, 2.15, -7.3));
  return parts;
}

export function createShipModel() {
  const ship = new THREE.Group();
  ship.add(mergedMesh([...hullParts(), ...cabinParts(), ...fittingParts()], "paint"));
  return ship;
}

/* Funnel openings, used to place the smoke. */
export const FUNNEL_TOPS = [new THREE.Vector3(0, 7.4, 1.65), new THREE.Vector3(0, 7.4, 4.05)];

/* ---------- Palm trees ---------- */

function createTrunkGeometry() {
  const parts = [];
  for (let i = 0; i < 9; i++) {
    const bend = (i / 9) ** 2 * 0.9;
    const segment = cylinder(0.19 - i * 0.008, 0.27 - i * 0.01, 0.46, 7);
    segment.rotateZ(-i * 0.04);
    parts.push(part(segment, i % 2 ? 0x9a6a40 : 0x7d5232, bend, 0.21 + i * 0.41, 0));
  }
  for (const [x, z] of [[0.72, 0.18], [1.06, 0.1], [0.86, -0.22]]) {
    parts.push(part(new THREE.IcosahedronGeometry(0.19, 1), 0x6b4423, x, 3.65, z));
  }
  return mergeGeometries(parts);
}

/* One drooping frond with a ragged edge, folded along its middle. */
function createFrond(length, droop) {
  const point = (t, side) => {
    const width = Math.sin(Math.PI * Math.min(t * 0.9 + 0.08, 1)) * 0.52;
    return [t * length, Math.sin(t * Math.PI * 0.8) * 0.7 - t * t * droop - Math.abs(side) * width * 0.35, side * width];
  };
  const quads = [];
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const start = i / steps;
    const end = (i + 1) / steps;
    for (const side of [-1, 1]) {
      quads.push([point(start, 0), point(end, 0), point(start + 0.04, side), point(start, side * 0.55)]);
    }
  }
  return quadsGeometry(quads);
}

function createFrondGeometry() {
  const parts = [];
  for (let i = 0; i < 9; i++) {
    const high = i % 3 === 0;
    const frond = createFrond(high ? 1.8 : 2.4, high ? 0.6 : 1.5);
    frond.rotateZ(high ? 0.55 : 0.1);
    frond.rotateY((i / 9) * Math.PI * 2);
    parts.push(part(frond, i % 2 ? 0x45b34c : 0x2f9446, 0.9, 3.8, 0));
  }
  return mergeGeometries(parts);
}

export function createPalms(count) {
  const trunks = new THREE.InstancedMesh(createTrunkGeometry(), surfaceMaterial("bark", 0xffffff), count);
  const fronds = new THREE.InstancedMesh(createFrondGeometry(), surfaceMaterial("leaf", 0xffffff), count);
  for (const mesh of [trunks, fronds]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  return [trunks, fronds];
}

/* ---------- Rocks, islands and lighthouse ---------- */

export function createRockModel(seed) {
  const boulder = (size, x, y, z, color) =>
    part(planarUVs(roughen(new THREE.IcosahedronGeometry(size, 1), 0.45, seed + x), 0.6), color, x, y, z);
  return mergedMesh([
    boulder(1, 0, 0, 0, 0x8b8f99),
    boulder(0.55, 0.75, -0.15, 0.35, 0x777c88),
    boulder(0.4, -0.7, -0.2, -0.45, 0x9a9ea6),
  ], "rock");
}

/* An irregular round layer whose coastline wobbles with the angle. */
function landLayer(topRadius, bottomRadius, height, seed) {
  const geometry = cylinder(topRadius, bottomRadius, height, 36);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const angle = Math.atan2(position.getZ(i), position.getX(i));
    const wobble = 1 + Math.sin(angle * 3 + seed) * 0.05 + Math.sin(angle * 7 + seed * 2) * 0.03;
    position.setXYZ(i, position.getX(i) * wobble, position.getY(i), position.getZ(i) * wobble);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function mountain(radius, height, seed) {
  const geometry = new THREE.ConeGeometry(radius, height, 13, 6, true);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const angle = Math.atan2(position.getZ(i), position.getX(i));
    const level = position.getY(i) / height + 0.5;
    const ridge = 1 + (Math.sin(angle * 4 + seed + level * 5) * 0.18 + Math.sin(angle * 7 + level * 11) * 0.1) * (1 - level);
    position.setXYZ(i, position.getX(i) * ridge, position.getY(i), position.getZ(i) * ridge);
  }
  const faceted = geometry.toNonIndexed();
  faceted.computeVertexNormals();
  return faceted;
}

/* Bare rock above the tree line. */
function colorSummit(geometry, summitHeight) {
  const { position, color } = geometry.attributes;
  const rock = new THREE.Color(0x9b948c);
  for (let i = 0; i < position.count; i += 3) {
    const height = (position.getY(i) + position.getY(i + 1) + position.getY(i + 2)) / 3;
    if (height < summitHeight) continue;
    for (let corner = i; corner < i + 3; corner++) color.setXYZ(corner, rock.r, rock.g, rock.b);
  }
  return geometry;
}

export function createIslandModel(radius, seed, hasMountain, random) {
  const island = new THREE.Group();
  const sand = [
    part(planarUVs(landLayer(radius * 0.86, radius, 2.4, seed), 0.22), 0xead6a0, 0, -0.3, 0),
  ];
  const greenery = [
    part(planarUVs(landLayer(radius * 0.6, radius * 0.7, 0.45, seed + 2), 0.18), 0x55ad4c, 0, 0.88, 0),
  ];
  if (hasMountain) {
    const height = 6 + random() * 4;
    const peak = part(planarUVs(mountain(radius * 0.5, height, seed), 0.16), 0x418f45, 0, 1.05 + height / 2, 0);
    greenery.push(colorSummit(peak, 1.05 + height * 0.68));
    const shoulder = part(planarUVs(mountain(radius * 0.3, height * 0.55, seed + 4), 0.16), 0x4a9c48, radius * 0.25, 1.05 + height * 0.27, radius * 0.12);
    greenery.push(shoulder);
  }
  for (let i = 0; i < 16; i++) {
    const angle = random() * Math.PI * 2;
    const distance = radius * (0.48 + random() * 0.14);
    const bush = roughen(new THREE.IcosahedronGeometry(0.45 + random() * 0.55, 1), 0.3, seed + i);
    bush.scale(1, 0.75, 1);
    greenery.push(part(planarUVs(bush, 0.5), i % 2 ? 0x2f8a42 : 0x66b84e, Math.cos(angle) * distance, 1.3, Math.sin(angle) * distance));
  }
  island.add(mergedMesh(sand, "sand"), mergedMesh(greenery, "grass"));
  return island;
}

export function createLighthouseModel() {
  const lighthouse = new THREE.Group();
  const parts = [part(cylinder(2.4, 2.8, 0.7, 12), 0x8b8f99, 0, 1.4, 0)];
  const bands = 5;
  for (let i = 0; i < bands; i++) {
    const bottom = 2 - i * 0.18;
    parts.push(part(cylinder(bottom - 0.18, bottom, 1.9, 20), i % 2 ? RED : WHITE, 0, 2.7 + i * 1.9, 0));
  }
  parts.push(part(cylinder(1.75, 1.45, 0.3, 20), DARK, 0, 11.35, 0));
  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2;
    parts.push(part(box(0.08, 0.6, 0.08), DARK, Math.cos(angle) * 1.65, 11.75, Math.sin(angle) * 1.65));
  }
  parts.push(part(new THREE.TorusGeometry(1.65, 0.06, 6, 28).rotateX(Math.PI / 2), DARK, 0, 12.05, 0));
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    parts.push(part(box(0.1, 1.4, 0.1), DARK, Math.cos(angle) * 1.02, 12.2, Math.sin(angle) * 1.02));
  }
  parts.push(part(new THREE.ConeGeometry(1.5, 1.2, 20), RED, 0, 13.5, 0));
  parts.push(part(new THREE.SphereGeometry(0.22, 10, 8), METAL, 0, 14.25, 0));
  parts.push(part(box(0.8, 1.4, 0.2), 0x5b3a29, 0, 2.45, 1.9));
  for (const [y, z] of [[5, 1.72], [8, 1.45]]) parts.push(part(box(0.4, 0.55, 0.2), GLASS, 0, y, z));
  lighthouse.add(mergedMesh(parts, "paint"));

  const lamp = new THREE.Mesh(cylinder(0.9, 0.9, 1.3, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe27a).multiplyScalar(4) }));
  lamp.position.y = 12.15;
  lighthouse.add(lamp);
  return lighthouse;
}

/* ---------- Passengers and buoys ---------- */

/* A passenger waving from a raft inside a life ring. */
export function createPassengerModel(shirtColor) {
  const parts = [];
  for (let i = -2; i <= 2; i++) {
    parts.push(part(new THREE.CylinderGeometry(0.2, 0.2, 1.9, 8).rotateX(Math.PI / 2), i % 2 ? 0x9a6a40 : 0x7d5232, i * 0.38, -0.55, 0));
  }
  for (let i = 0; i < 8; i++) {
    const arc = new THREE.TorusGeometry(1.45, 0.24, 8, 6, Math.PI / 4).rotateZ((i / 8) * Math.PI * 2).rotateX(Math.PI / 2);
    parts.push(part(arc, i % 2 ? WHITE : RED, 0, -0.55, 0));
  }
  for (const side of [-1, 1]) {
    parts.push(part(box(0.2, 0.65, 0.22), NAVY, side * 0.15, -0.05, 0));
    parts.push(part(box(0.16, 0.7, 0.16).rotateZ(-side * 0.6), shirtColor, side * 0.52, 0.95, 0));
    parts.push(part(new THREE.SphereGeometry(0.11, 8, 6), 0xd99a72, side * 0.73, 1.27, 0));
  }
  parts.push(part(new THREE.CapsuleGeometry(0.28, 0.45, 4, 10), shirtColor, 0, 0.6, 0));
  parts.push(part(new THREE.SphereGeometry(0.27, 12, 10), 0xd99a72, 0, 1.3, 0));
  parts.push(part(new THREE.SphereGeometry(0.29, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.45), 0x4a2c1d, 0, 1.33, 0.03));
  return mergedMesh(parts, "paint");
}

export function createBuoys(count) {
  const parts = [
    part(cylinder(0.85, 0.65, 0.9, 12), RED, 0, 0.25, 0),
    part(cylinder(0.87, 0.87, 0.2, 12), WHITE, 0, 0.45, 0),
    part(cylinder(0.12, 0.5, 1.9, 6), RED, 0, 1.65, 0),
    part(cylinder(0.32, 0.32, 0.12, 8), DARK, 0, 2.65, 0),
    part(new THREE.SphereGeometry(0.24, 10, 8), 0xffd36b, 0, 2.9, 0),
  ];
  const buoys = new THREE.InstancedMesh(mergeGeometries(parts), surfaceMaterial("paint", 0xffffff), count);
  buoys.castShadow = true;
  return buoys;
}

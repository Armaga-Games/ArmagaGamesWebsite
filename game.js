import * as THREE from "three";

const WORLD_RADIUS = 190;
const SHIP_RADIUS = 3.5;
const PICKUP_TOTAL = 12;
const BEST_TIME_KEY = "armaga-cruise-best";

const stage = document.getElementById("stage");
const canvas = document.getElementById("game-canvas");
const overlay = document.getElementById("overlay");
const overlayTitle = document.getElementById("overlay-title");
const overlayText = document.getElementById("overlay-text");
const startButton = document.getElementById("start-btn");
const hud = document.getElementById("hud");
const hudCount = document.getElementById("hud-count");
const hudTime = document.getElementById("hud-time");
const hudSpeed = document.getElementById("hud-speed");
const hudArrow = document.getElementById("hud-arrow");
const hudDistance = document.getElementById("hud-dist");
const toast = document.getElementById("toast");
const fullscreenButton = document.getElementById("fs-btn");
const touchControls = document.getElementById("touch");

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
} catch (error) {
  overlayTitle.textContent = "WebGL not available";
  overlayText.textContent = "Your browser or graphics driver could not start 3D graphics. Try another browser.";
  startButton.hidden = true;
  throw error;
}

/* ---------- Helpers ---------- */

function createRandom(seed) {
  return function random() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const materialCache = new Map();
function flatMaterial(color) {
  if (!materialCache.has(color)) {
    materialCache.set(color, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  }
  return materialCache.get(color);
}

function addMesh(parent, geometry, color, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, flatMaterial(color));
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function waveHeight(x, z, time) {
  return (
    Math.sin(x * 0.09 + time * 1.1) * 0.18 +
    Math.cos(z * 0.12 + time * 0.9) * 0.14 +
    Math.sin((x + z) * 0.05 + time * 0.6) * 0.1
  );
}

/* ---------- Scene ---------- */

const SKY_COLOR = 0x9fd8f0;
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY_COLOR);
scene.fog = new THREE.Fog(SKY_COLOR, 90, 330);

const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 600);
scene.add(new THREE.HemisphereLight(0xffffff, 0x3a7ca5, 1.0));
const sunLight = new THREE.DirectionalLight(0xfff1d6, 1.1);
sunLight.position.set(-50, 80, 30);
scene.add(sunLight);

const sun = new THREE.Mesh(
  new THREE.SphereGeometry(10, 10, 8),
  new THREE.MeshBasicMaterial({ color: 0xfff2c0, fog: false })
);
scene.add(sun);

/* Water: one plane whose heights are animated on the CPU at a low rate. */
const waterGeometry = new THREE.PlaneGeometry(900, 900, 110, 110);
waterGeometry.rotateX(-Math.PI / 2);
const waterPositions = waterGeometry.attributes.position;
const waterBase = new Float32Array(waterPositions.count * 2);
for (let i = 0; i < waterPositions.count; i++) {
  waterBase[i * 2] = waterPositions.getX(i);
  waterBase[i * 2 + 1] = waterPositions.getZ(i);
}
const water = new THREE.Mesh(waterGeometry, flatMaterial(0x1f93cf));
scene.add(water);

function updateWater(time) {
  for (let i = 0; i < waterPositions.count; i++) {
    waterPositions.setY(i, waveHeight(waterBase[i * 2], waterBase[i * 2 + 1], time));
  }
  waterPositions.needsUpdate = true;
}

/* ---------- Cruise ship ---------- */

function createHullGeometry(depth) {
  const outline = new THREE.Shape();
  outline.moveTo(-2.3, -8);
  outline.lineTo(2.3, -8);
  outline.lineTo(2.7, 2);
  outline.quadraticCurveTo(2.4, 6.5, 0, 10);
  outline.quadraticCurveTo(-2.4, 6.5, -2.7, 2);
  outline.lineTo(-2.3, -8);
  const geometry = new THREE.ExtrudeGeometry(outline, { depth, bevelEnabled: false, curveSegments: 4 });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function createShip() {
  const ship = new THREE.Group();

  const lowerHull = new THREE.Mesh(createHullGeometry(1.3), flatMaterial(0x7d1f2c));
  lowerHull.scale.set(0.95, 1, 0.98);
  lowerHull.position.y = -0.9;
  ship.add(lowerHull);

  const upperHull = new THREE.Mesh(createHullGeometry(1.2), flatMaterial(0xf4f1ee));
  upperHull.position.y = 0.4;
  ship.add(upperHull);

  const white = 0xffffff;
  const glass = 0x1b3a5c;
  addMesh(ship, new THREE.BoxGeometry(4.4, 1.3, 9), white, 0, 2.25, 1.5);
  addMesh(ship, new THREE.BoxGeometry(4.5, 0.28, 8.8), glass, 0, 2.3, 1.5);
  addMesh(ship, new THREE.BoxGeometry(3.8, 1.2, 7), white, 0, 3.5, 2.5);
  addMesh(ship, new THREE.BoxGeometry(3.9, 0.26, 6.8), glass, 0, 3.55, 2.5);
  addMesh(ship, new THREE.BoxGeometry(3.2, 1.1, 5), white, 0, 4.65, 3);
  addMesh(ship, new THREE.BoxGeometry(3.3, 0.24, 4.8), glass, 0, 4.7, 3);

  addMesh(ship, new THREE.BoxGeometry(3.4, 1.1, 2), white, 0, 3.45, -1.8);
  addMesh(ship, new THREE.BoxGeometry(3.5, 0.4, 2.05), glass, 0, 3.6, -1.8);
  addMesh(ship, new THREE.CylinderGeometry(0.04, 0.04, 2, 4), 0xcccccc, 0, 5, -1.8);

  addMesh(ship, new THREE.CylinderGeometry(0.75, 0.95, 2.4, 10), 0xff8a3d, 0, 6.4, 3.2);
  addMesh(ship, new THREE.CylinderGeometry(0.8, 0.8, 0.5, 10), 0x2a1a30, 0, 7.45, 3.2);

  const lifeboatGeometry = new THREE.BoxGeometry(0.6, 0.5, 2.2);
  addMesh(ship, lifeboatGeometry, 0xff8a3d, 2.5, 2.4, 1);
  addMesh(ship, lifeboatGeometry, 0xff8a3d, -2.5, 2.4, 1);

  return ship;
}

const shipModel = createShip();
shipModel.rotation.order = "YXZ";
scene.add(shipModel);

/* ---------- World ---------- */

const random = createRandom(7);
const colliders = [];

function randomPointInDisk(radius) {
  const angle = random() * Math.PI * 2;
  const distance = Math.sqrt(random()) * radius;
  return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance };
}

function isFarFromColliders(x, z, margin) {
  return colliders.every((c) => Math.hypot(x - c.x, z - c.z) > c.r + margin);
}

function createIslands() {
  const palmTrunkGeometry = new THREE.CylinderGeometry(0.18, 0.28, 3.2, 5);
  palmTrunkGeometry.translate(0, 1.6, 0);
  const palmLeavesGeometry = new THREE.ConeGeometry(1.9, 1.1, 6);
  palmLeavesGeometry.translate(0, 3.5, 0);
  const maxPalms = 80;
  const palmTrunks = new THREE.InstancedMesh(palmTrunkGeometry, flatMaterial(0x7a5230), maxPalms);
  const palmLeaves = new THREE.InstancedMesh(palmLeavesGeometry, flatMaterial(0x2e9e50), maxPalms);
  let palmCount = 0;
  const palmMatrix = new THREE.Matrix4();
  const palmQuaternion = new THREE.Quaternion();
  const palmEuler = new THREE.Euler();

  const islandCount = 7;
  let attempts = 0;
  for (let index = 0; index < islandCount && attempts < 400; attempts++) {
    const radius = 12 + random() * 10;
    const { x, z } = randomPointInDisk(150);
    if (Math.hypot(x, z) < 45 + radius) continue;
    if (!isFarFromColliders(x, z, radius + 14)) continue;

    const island = new THREE.Group();
    island.position.set(x, 0, z);
    addMesh(island, new THREE.CylinderGeometry(radius * 0.85, radius, 2.4, 10), 0xe8d49a, 0, -0.3, 0);
    addMesh(island, new THREE.CylinderGeometry(radius * 0.65, radius * 0.7, 0.4, 10), 0x4caf50, 0, 0.9, 0);

    if (index === 0) {
      addMesh(island, new THREE.CylinderGeometry(1.5, 2, 3.6, 8), 0xf2f2f2, 0, 2.7, 0);
      addMesh(island, new THREE.CylinderGeometry(1.3, 1.5, 3.6, 8), 0xd63a3a, 0, 6.1, 0);
      addMesh(island, new THREE.CylinderGeometry(1.1, 1.3, 3.6, 8), 0xf2f2f2, 0, 9.5, 0);
      addMesh(island, new THREE.CylinderGeometry(1.3, 1.3, 1.4, 8), 0xffe27a, 0, 12, 0).material = new THREE.MeshBasicMaterial({ color: 0xffe27a });
      addMesh(island, new THREE.ConeGeometry(1.7, 1.4, 8), 0xd63a3a, 0, 13.4, 0);
    } else {
      const hillHeight = 6 + random() * 4;
      addMesh(island, new THREE.ConeGeometry(radius * 0.55, hillHeight, 6), 0x3f9d4a, 0, 1.1 + hillHeight / 2, 0);
      addMesh(island, new THREE.ConeGeometry(radius * 0.3, hillHeight * 0.6, 6), 0x8a8f99, radius * 0.18, 1.1 + hillHeight * 0.45, radius * 0.1);
    }
    scene.add(island);
    colliders.push({ x, z, r: radius * 0.95 });

    const palmsOnIsland = 6 + Math.floor(random() * 4);
    for (let p = 0; p < palmsOnIsland && palmCount < maxPalms; p++) {
      const angle = random() * Math.PI * 2;
      const distance = radius * (0.62 + random() * 0.2);
      const scale = 0.8 + random() * 0.5;
      palmEuler.set((random() - 0.5) * 0.25, random() * Math.PI * 2, (random() - 0.5) * 0.25);
      palmQuaternion.setFromEuler(palmEuler);
      palmMatrix.compose(
        new THREE.Vector3(x + Math.cos(angle) * distance, 1.1, z + Math.sin(angle) * distance),
        palmQuaternion,
        new THREE.Vector3(scale, scale, scale)
      );
      palmTrunks.setMatrixAt(palmCount, palmMatrix);
      palmLeaves.setMatrixAt(palmCount, palmMatrix);
      palmCount++;
    }
    index++;
  }
  palmTrunks.count = palmCount;
  palmLeaves.count = palmCount;
  scene.add(palmTrunks, palmLeaves);
}

function createRocks() {
  const rockGeometry = new THREE.DodecahedronGeometry(1, 0);
  let placed = 0;
  for (let attempts = 0; placed < 18 && attempts < 400; attempts++) {
    const radius = 2 + random() * 1.5;
    const { x, z } = randomPointInDisk(170);
    if (Math.hypot(x, z) < 30) continue;
    if (!isFarFromColliders(x, z, radius + 8)) continue;
    const rock = addMesh(scene, rockGeometry, 0x7a7f8c, x, radius * 0.25, z);
    rock.scale.set(radius, radius * 0.8, radius);
    rock.rotation.y = random() * Math.PI;
    colliders.push({ x, z, r: radius * 0.9 });
    placed++;
  }
}

function createBoundaryMarkers() {
  const markerCount = 48;
  const markers = new THREE.InstancedMesh(new THREE.ConeGeometry(0.8, 3, 5), flatMaterial(0xff5a4d), markerCount);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < markerCount; i++) {
    const angle = (i / markerCount) * Math.PI * 2;
    matrix.makeTranslation(Math.cos(angle) * (WORLD_RADIUS + 6), 1, Math.sin(angle) * (WORLD_RADIUS + 6));
    markers.setMatrixAt(i, matrix);
  }
  scene.add(markers);
}

const clouds = [];
function createClouds() {
  const cloudGeometry = new THREE.IcosahedronGeometry(1, 0);
  for (let i = 0; i < 12; i++) {
    const cloud = new THREE.Group();
    for (let p = 0; p < 3; p++) {
      const puff = addMesh(cloud, cloudGeometry, 0xffffff, p * 5 - 5, random() * 1.5, random() * 3);
      puff.scale.set(5 + random() * 3, 2.5 + random() * 1.5, 4 + random() * 2);
    }
    cloud.position.set((random() - 0.5) * 520, 50 + random() * 25, (random() - 0.5) * 520);
    scene.add(cloud);
    clouds.push(cloud);
  }
}

createIslands();
createRocks();
createBoundaryMarkers();
createClouds();

/* ---------- Passengers (pickups) ---------- */

const pickups = [];
function createPickups() {
  const ringGeometry = new THREE.TorusGeometry(1.4, 0.4, 6, 12);
  const beamGeometry = new THREE.CylinderGeometry(0.5, 0.5, 30, 6, 1, true);
  const ringMaterial = new THREE.MeshBasicMaterial({ color: 0xffa63d });
  const beamMaterial = new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });

  while (pickups.length < PICKUP_TOTAL) {
    const { x, z } = randomPointInDisk(WORLD_RADIUS - 15);
    if (Math.hypot(x, z) < 25) continue;
    if (!isFarFromColliders(x, z, 9)) continue;
    if (pickups.some((p) => Math.hypot(x - p.x, z - p.z) < 25)) continue;

    const group = new THREE.Group();
    group.add(new THREE.Mesh(ringGeometry, ringMaterial));
    const beam = new THREE.Mesh(beamGeometry, beamMaterial);
    beam.position.y = 15;
    group.add(beam);
    group.position.set(x, 1, z);
    scene.add(group);
    pickups.push({ x, z, group, collected: false, phase: random() * 6 });
  }
}
createPickups();

/* ---------- Wake foam ---------- */

const WAKE_POOL_SIZE = 32;
const wakeMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });
const wakeGeometry = new THREE.CircleGeometry(1, 12);
wakeGeometry.rotateX(-Math.PI / 2);
const wake = [];
for (let i = 0; i < WAKE_POOL_SIZE; i++) {
  const mesh = new THREE.Mesh(wakeGeometry, wakeMaterial);
  mesh.visible = false;
  scene.add(mesh);
  wake.push({ mesh, age: 1 });
}
let wakeIndex = 0;
let wakeTimer = 0;

function spawnWake(x, z) {
  const particle = wake[wakeIndex];
  wakeIndex = (wakeIndex + 1) % WAKE_POOL_SIZE;
  particle.age = 0;
  particle.mesh.position.set(x, 0.45, z);
  particle.mesh.visible = true;
}

function updateWake(dt, playing) {
  wakeTimer -= dt;
  if (playing && ship.speed > 3 && wakeTimer <= 0) {
    wakeTimer = 0.07;
    const sternX = ship.x + Math.sin(ship.heading) * 8;
    const sternZ = ship.z + Math.cos(ship.heading) * 8;
    const sideX = Math.cos(ship.heading) * 2.2;
    const sideZ = -Math.sin(ship.heading) * 2.2;
    spawnWake(sternX + sideX, sternZ + sideZ);
    spawnWake(sternX - sideX, sternZ - sideZ);
  }
  for (const particle of wake) {
    if (!particle.mesh.visible) continue;
    particle.age += dt / 1.6;
    if (particle.age >= 1) {
      particle.mesh.visible = false;
      continue;
    }
    const size = (1 - particle.age) * 1.0;
    particle.mesh.scale.set(size, 1, size);
  }
}

/* ---------- Game state ---------- */

const input = { left: false, right: false, throttle: false, brake: false, boost: false };
const ship = { x: 0, z: 0, heading: 0, speed: 0, steer: 0, bumpCooldown: 0 };
const game = { state: "menu", elapsed: 0, collected: 0, orbit: 0 };
let clock = 0;

function resetGame() {
  Object.assign(ship, { x: 0, z: 0, heading: 0, speed: 0, steer: 0, bumpCooldown: 0 });
  Object.assign(game, { elapsed: 0, collected: 0 });
  for (const pickup of pickups) {
    pickup.collected = false;
    pickup.group.visible = true;
  }
  for (const particle of wake) particle.mesh.visible = false;
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

let toastTimer = 0;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 1600);
}

function readBestTime() {
  try {
    return Number(localStorage.getItem(BEST_TIME_KEY)) || 0;
  } catch {
    return 0;
  }
}

function saveBestTime(seconds) {
  try {
    localStorage.setItem(BEST_TIME_KEY, String(seconds));
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
}

function showOverlay(title, text, buttonLabel) {
  overlayTitle.textContent = title;
  overlayText.textContent = text;
  startButton.textContent = buttonLabel;
  overlay.hidden = false;
  hud.hidden = true;
}

function startPlaying() {
  if (game.state === "won" || game.state === "menu") resetGame();
  game.state = "playing";
  overlay.hidden = true;
  hud.hidden = false;
  startButton.blur();
}

function pauseGame() {
  if (game.state !== "playing") return;
  game.state = "paused";
  for (const key of Object.keys(input)) input[key] = false;
  showOverlay("Paused", "Take a breath. Your passengers can wait.", "Resume");
  hud.hidden = false;
}

function winGame() {
  game.state = "won";
  const best = readBestTime();
  const isRecord = best === 0 || game.elapsed < best;
  if (isRecord) saveBestTime(game.elapsed);
  const bestText = isRecord ? "New best time!" : `Best time ${formatTime(best)}`;
  showOverlay("Voyage complete", `All ${PICKUP_TOTAL} passengers aboard in ${formatTime(game.elapsed)}. ${bestText}`, "Sail again");
}

function stepShip(dt) {
  const maxSpeed = input.boost ? 22 : 14;
  let targetSpeed = 0;
  let response = 0.4;
  if (input.throttle) {
    targetSpeed = maxSpeed;
    response = 0.9;
  } else if (input.brake) {
    targetSpeed = -4;
    response = 1.4;
  }
  ship.speed += (targetSpeed - ship.speed) * Math.min(1, response * dt);

  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  ship.steer += (steerInput - ship.steer) * Math.min(1, dt * 4);
  ship.heading += ship.steer * 0.9 * dt * THREE.MathUtils.clamp(ship.speed / 6, -1, 1);

  ship.x += -Math.sin(ship.heading) * ship.speed * dt;
  ship.z += -Math.cos(ship.heading) * ship.speed * dt;

  ship.bumpCooldown = Math.max(0, ship.bumpCooldown - dt);
  for (const collider of colliders) {
    const dx = ship.x - collider.x;
    const dz = ship.z - collider.z;
    const distance = Math.hypot(dx, dz) || 0.001;
    const minimum = collider.r + SHIP_RADIUS;
    if (distance >= minimum) continue;
    ship.x = collider.x + (dx / distance) * minimum;
    ship.z = collider.z + (dz / distance) * minimum;
    if (ship.speed > 3 && ship.bumpCooldown === 0) {
      ship.speed *= 0.4;
      ship.bumpCooldown = 0.6;
      showToast("Bump! Watch the shallows");
    }
  }

  const fromCenter = Math.hypot(ship.x, ship.z);
  if (fromCenter > WORLD_RADIUS) {
    ship.x *= WORLD_RADIUS / fromCenter;
    ship.z *= WORLD_RADIUS / fromCenter;
    ship.speed *= 0.97;
  }
}

function checkPickups() {
  for (const pickup of pickups) {
    if (pickup.collected) continue;
    if (Math.hypot(ship.x - pickup.x, ship.z - pickup.z) > 6) continue;
    pickup.collected = true;
    pickup.group.visible = false;
    game.collected++;
    showToast(`Passenger aboard! ${game.collected} / ${PICKUP_TOTAL}`);
  }
  if (game.collected >= PICKUP_TOTAL) winGame();
}

function nearestPickup() {
  let nearest = null;
  let nearestDistance = Infinity;
  for (const pickup of pickups) {
    if (pickup.collected) continue;
    const distance = Math.hypot(pickup.x - ship.x, pickup.z - ship.z);
    if (distance < nearestDistance) {
      nearest = pickup;
      nearestDistance = distance;
    }
  }
  return nearest ? { pickup: nearest, distance: nearestDistance } : null;
}

let hudTimer = 0;
function updateHud(dt) {
  hudTimer -= dt;
  if (hudTimer > 0) return;
  hudTimer = 0.1;
  hudCount.textContent = `${game.collected} / ${PICKUP_TOTAL}`;
  hudTime.textContent = formatTime(game.elapsed);
  hudSpeed.textContent = `${Math.round(Math.abs(ship.speed) * 1.3)} kn`;
  const target = nearestPickup();
  if (!target) return;
  const dx = target.pickup.x - ship.x;
  const dz = target.pickup.z - ship.z;
  const ahead = dx * -Math.sin(ship.heading) + dz * -Math.cos(ship.heading);
  const side = dx * Math.cos(ship.heading) + dz * -Math.sin(ship.heading);
  hudArrow.style.transform = `rotate(${Math.atan2(side, ahead)}rad)`;
  hudDistance.textContent = `${Math.round(target.distance)} m`;
}

/* ---------- Rendering ---------- */

const cameraTarget = new THREE.Vector3();
const cameraGoal = new THREE.Vector3();

function updateCamera(dt) {
  const forwardX = -Math.sin(ship.heading);
  const forwardZ = -Math.cos(ship.heading);
  if (game.state === "playing") {
    cameraGoal.set(ship.x - forwardX * 24, 11, ship.z - forwardZ * 24);
    cameraTarget.set(ship.x + forwardX * 8, 2, ship.z + forwardZ * 8);
  } else {
    game.orbit += dt * 0.2;
    cameraGoal.set(ship.x + Math.cos(game.orbit) * 34, 12, ship.z + Math.sin(game.orbit) * 34);
    cameraTarget.set(ship.x, 3, ship.z);
  }
  camera.position.lerp(cameraGoal, 1 - Math.exp(-dt * 3));
  camera.lookAt(cameraTarget);
  sun.position.set(camera.position.x - 200, 130, camera.position.z - 320);
}

function updateScene(dt) {
  const wave = waveHeight(ship.x, ship.z, clock);
  shipModel.position.set(ship.x, 0.35 + wave * 0.8, ship.z);
  shipModel.rotation.set(
    Math.sin(clock * 0.9) * 0.015 - ship.speed * 0.0006,
    ship.heading,
    -ship.steer * ship.speed * 0.003 + Math.sin(clock * 1.3) * 0.02
  );

  for (const pickup of pickups) {
    if (pickup.collected) continue;
    pickup.group.position.y = 1 + Math.sin(clock * 2 + pickup.phase) * 0.35;
    pickup.group.rotation.y = clock * 1.5;
  }
  for (const cloud of clouds) {
    cloud.position.x += dt * 1.5;
    if (cloud.position.x > 280) cloud.position.x = -280;
  }
}

function resize() {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
renderer.setPixelRatio(pixelRatio);
new ResizeObserver(resize).observe(stage);
resize();

/* Lower the render resolution automatically if the frame rate is poor. */
let slowFrameSum = 0;
let slowFrameCount = 0;
let waterStride = 2;
function adaptQuality(dt) {
  slowFrameSum += dt;
  slowFrameCount++;
  if (slowFrameCount < 90) return;
  const averageFrame = slowFrameSum / slowFrameCount;
  slowFrameSum = 0;
  slowFrameCount = 0;
  if (averageFrame <= 1 / 40) return;
  if (pixelRatio > 0.7) {
    pixelRatio = Math.max(0.7, pixelRatio - 0.2);
    renderer.setPixelRatio(pixelRatio);
    resize();
  } else {
    waterStride = 4;
  }
}

let frameNumber = 0;
let lastTime = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;
  clock += dt;
  frameNumber++;

  if (game.state === "playing") {
    game.elapsed += dt;
    stepShip(dt);
    checkPickups();
    updateHud(dt);
  }
  updateWake(dt, game.state === "playing");
  if (frameNumber % waterStride === 0) updateWater(clock);
  updateScene(dt);
  updateCamera(dt);
  renderer.render(scene, camera);
  adaptQuality(dt);
}

/* ---------- Input ---------- */

const keyMap = {
  KeyW: "throttle", ArrowUp: "throttle",
  KeyS: "brake", ArrowDown: "brake",
  KeyA: "left", ArrowLeft: "left",
  KeyD: "right", ArrowRight: "right",
  ShiftLeft: "boost", ShiftRight: "boost",
};

window.addEventListener("keydown", (event) => {
  if (event.code === "Escape") {
    pauseGame();
    return;
  }
  const action = keyMap[event.code];
  if (!action || game.state !== "playing") return;
  input[action] = true;
  event.preventDefault();
});
window.addEventListener("keyup", (event) => {
  const action = keyMap[event.code];
  if (action) input[action] = false;
});
window.addEventListener("blur", pauseGame);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pauseGame();
});

startButton.addEventListener("click", startPlaying);

fullscreenButton.addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else stage.requestFullscreen?.();
});

if (window.matchMedia("(pointer: coarse)").matches) {
  touchControls.hidden = false;
}
touchControls.querySelectorAll("button").forEach((button) => {
  const action = button.dataset.input;
  const press = (event) => {
    event.preventDefault();
    input[action] = true;
  };
  const release = () => {
    input[action] = false;
  };
  button.addEventListener("pointerdown", press);
  button.addEventListener("pointerup", release);
  button.addEventListener("pointerleave", release);
  button.addEventListener("pointercancel", release);
});

showOverlay("Set sail", `Pick up all ${PICKUP_TOTAL} passengers as fast as you can. Follow the orange beams.`, "Set sail");
requestAnimationFrame(frame);


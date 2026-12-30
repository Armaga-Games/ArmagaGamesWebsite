import * as THREE from "three";
import {
  createContactShadow,
  createLighthouseBeams,
  createWater,
  loadSky,
  softDotTexture,
  sunUniforms,
} from "./game-graphics.js";
import {
  FUNNEL_TOPS,
  createBuoys,
  createIslandModel,
  createLighthouseModel,
  createPalms,
  createPassengerModel,
  createRockModel,
  createShipModel,
} from "./game-models.js";
import { createParticles, createPostProcessing } from "./game-effects.js";

const WORLD_RADIUS = 190;
const SHIP_RADIUS = 3.5;
const PICKUP_TOTAL = 12;
const BEST_TIME_KEY = "armaga-cruise-best";
const QUALITY_KEY = "armaga-cruise-quality";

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
const qualityButton = document.getElementById("quality-btn");

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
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

function waveHeight(x, z, time) {
  return (
    Math.sin(x * 0.09 + time * 1.1) * 0.18 +
    Math.cos(z * 0.12 + time * 0.9) * 0.14 +
    Math.sin((x + z) * 0.05 + time * 0.6) * 0.1
  );
}

/* ---------- Scene ---------- */

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fd8f0);
scene.fog = new THREE.Fog(0xb9d6e4, 140, 480);

const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 900);

renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

/* Stands in for sky light until the HDRI has loaded. */
const fillLight = new THREE.HemisphereLight(0xffffff, 0x3a7ca5, 1.6);
scene.add(fillLight);

const sunLight = new THREE.DirectionalLight(sunUniforms.sunColor.value, 2.4);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.radius = 3;
sunLight.shadow.bias = -0.0004;
sunLight.shadow.normalBias = 0.05;
Object.assign(sunLight.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, near: 10, far: 320 });
scene.add(sunLight, sunLight.target);

const water = createWater();
scene.add(water);

/* The reflection renders the scene a second time, so Low quality refreshes it less often. */
let frameNumber = 0;
let reflectionInterval = 1;
const renderReflection = water.onBeforeRender;
water.onBeforeRender = (...args) => {
  if (frameNumber % reflectionInterval === 0) renderReflection(...args);
};

/* ---------- Cruise ship ---------- */

const shipModel = createShipModel();
shipModel.rotation.order = "YXZ";
scene.add(shipModel);

/* ---------- World ---------- */

const random = createRandom(7);
const lighthouseBeams = createLighthouseBeams();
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
  const maxPalms = 80;
  const [palmTrunks, palmLeaves] = createPalms(maxPalms);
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

    const island = createIslandModel(radius, attempts, index > 0, random);
    island.position.set(x, 0, z);

    if (index === 0) {
      island.add(createLighthouseModel());
      lighthouseBeams.position.set(x, 12.15, z);
      scene.add(lighthouseBeams);
      const lighthouseShadow = createContactShadow(8);
      lighthouseShadow.position.y = 1.12;
      island.add(lighthouseShadow);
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
      const onGrass = distance < radius * 0.68;
      const palmShadow = createContactShadow(2.6 * scale);
      palmShadow.position.set(x + Math.cos(angle) * distance, onGrass ? 1.12 : 0.92, z + Math.sin(angle) * distance);
      scene.add(palmShadow);
      palmCount++;
    }
    index++;
  }
  palmTrunks.count = palmCount;
  palmLeaves.count = palmCount;
  scene.add(palmTrunks, palmLeaves);
}

function createRocks() {
  let placed = 0;
  for (let attempts = 0; placed < 18 && attempts < 400; attempts++) {
    const radius = 2 + random() * 1.5;
    const { x, z } = randomPointInDisk(170);
    if (Math.hypot(x, z) < 30) continue;
    if (!isFarFromColliders(x, z, radius + 8)) continue;
    const rock = createRockModel(placed);
    rock.position.set(x, radius * 0.2, z);
    rock.scale.set(radius, radius * 0.8, radius);
    rock.rotation.y = random() * Math.PI * 2;
    scene.add(rock);
    colliders.push({ x, z, r: radius * 0.9 });
    placed++;
  }
}

function createBoundaryMarkers() {
  const markerCount = 48;
  const markers = createBuoys(markerCount);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < markerCount; i++) {
    const angle = (i / markerCount) * Math.PI * 2;
    matrix.makeTranslation(Math.cos(angle) * (WORLD_RADIUS + 6), 0, Math.sin(angle) * (WORLD_RADIUS + 6));
    markers.setMatrixAt(i, matrix);
  }
  scene.add(markers);
}

createIslands();
createRocks();
createBoundaryMarkers();

/* ---------- Passengers (pickups) ---------- */

const pickups = [];
function createPickups() {
  const shirtColors = [0xff6b5e, 0x4aa8ff, 0xffc93d, 0xc86bfa];
  const ringGeometry = new THREE.TorusGeometry(2.1, 0.08, 6, 40).rotateX(Math.PI / 2);
  const beamGeometry = new THREE.CylinderGeometry(0.5, 0.5, 30, 6, 1, true);
  const ringMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffa63d).multiplyScalar(2.5) });
  const beamMaterial = new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });

  while (pickups.length < PICKUP_TOTAL) {
    const { x, z } = randomPointInDisk(WORLD_RADIUS - 15);
    if (Math.hypot(x, z) < 25) continue;
    if (!isFarFromColliders(x, z, 9)) continue;
    if (pickups.some((p) => Math.hypot(x - p.x, z - p.z) < 25)) continue;

    const group = new THREE.Group();
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.position.y = -0.55;
    group.add(ring, createPassengerModel(shirtColors[pickups.length % shirtColors.length]));
    const beam = new THREE.Mesh(beamGeometry, beamMaterial);
    beam.position.y = 18;
    group.add(beam);
    group.position.set(x, 1, z);
    scene.add(group);
    pickups.push({ x, z, group, collected: false, phase: random() * 6 });
  }
}
createPickups();

/* ---------- Wake foam ---------- */

const WAKE_POOL_SIZE = 80;
const wakeMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, map: softDotTexture, transparent: true, opacity: 0.5, depthWrite: false });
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
  particle.mesh.position.set(x, 0.15, z);
  particle.mesh.visible = true;
}

function updateWake(dt, playing) {
  wakeTimer -= dt;
  if (playing && ship.speed > 3 && wakeTimer <= 0) {
    wakeTimer = 0.045;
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
    const size = (1 - particle.age) * 1.1;
    particle.mesh.scale.set(size, 1, size);
  }
}

/* ---------- Smoke, spray and sparkles ---------- */

const particles = createParticles();
scene.add(particles.points);

const smokeColor = new THREE.Color(0x9a96a0);
const sprayColor = new THREE.Color(0xf2fbff);
const sparkleColor = new THREE.Color(0xffc24d).multiplyScalar(4);
const spawnPoint = new THREE.Vector3();
const spawnVelocity = new THREE.Vector3();
let smokeTimer = 0;
let sprayTimer = 0;

function emitShipParticles(dt) {
  smokeTimer -= dt;
  if (smokeTimer <= 0) {
    smokeTimer = 0.11;
    for (const funnelTop of FUNNEL_TOPS) {
      shipModel.localToWorld(spawnPoint.copy(funnelTop));
      spawnVelocity.set(Math.random() - 0.5, 2 + Math.random(), Math.random() - 0.5);
      particles.emit({ position: spawnPoint, velocity: spawnVelocity, color: smokeColor, opacity: 0.35, size: 0.9, growth: 1.3, life: 2.4 });
    }
  }

  sprayTimer -= dt;
  if (game.state !== "playing" || ship.speed < 6 || sprayTimer > 0) return;
  sprayTimer = 0.04;
  for (const side of [-1, 1]) {
    spawnPoint.set(side * 1.6, 0, -8);
    shipModel.localToWorld(spawnPoint);
    spawnPoint.y = 0.3;
    spawnVelocity.set(side * (2 + Math.random() * 2), 2 + Math.random() * 2, (Math.random() - 0.5) * 2);
    spawnVelocity.applyAxisAngle(THREE.Object3D.DEFAULT_UP, ship.heading);
    particles.emit({ position: spawnPoint, velocity: spawnVelocity, color: sprayColor, opacity: 0.8, size: 0.5, growth: 0.6, life: 0.8, gravity: 9 });
  }
}

function emitPickupSparkles(x, z) {
  spawnPoint.set(x, 1.5, z);
  for (let i = 0; i < 40; i++) {
    spawnVelocity.set(Math.random() * 10 - 5, 3 + Math.random() * 8, Math.random() * 10 - 5);
    particles.emit({ position: spawnPoint, velocity: spawnVelocity, color: sparkleColor, opacity: 1, size: 0.6, growth: 0, life: 1.1, gravity: 10 });
  }
}

/* ---------- Game state ---------- */

const input = { left: false, right: false, throttle: false, brake: false, boost: false };
const ship = { x: 0, z: 0, heading: 0, speed: 0, steer: 0, bumpCooldown: 0 };
const game = { state: "menu", elapsed: 0, collected: 0, orbit: 0 };
let clock = 0;

function resetGame() {
  Object.assign(ship, { x: 0, z: 0, heading: headingTowardSun(), speed: 0, steer: 0, bumpCooldown: 0 });
  Object.assign(game, { elapsed: 0, collected: 0 });
  for (const pickup of pickups) {
    pickup.collected = false;
    pickup.group.visible = true;
  }
  for (const particle of wake) particle.mesh.visible = false;
  particles.clear();
}

function headingTowardSun() {
  const { x, z } = sunUniforms.sunDirection.value;
  return Math.atan2(-x, -z) + 0.6;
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
    emitPickupSparkles(pickup.x, pickup.z);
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
}

function updateScene() {
  const wave = waveHeight(ship.x, ship.z, clock);
  shipModel.position.set(ship.x, 0.35 + wave * 0.8, ship.z);
  shipModel.rotation.set(
    Math.sin(clock * 0.9) * 0.015 - ship.speed * 0.0006,
    ship.heading,
    -ship.steer * ship.speed * 0.003 + Math.sin(clock * 1.3) * 0.02
  );

  for (const pickup of pickups) {
    if (pickup.collected) continue;
    pickup.group.position.y = 0.85 + Math.sin(clock * 2 + pickup.phase) * 0.18;
    pickup.group.rotation.y = clock * 0.6 + pickup.phase;
  }
  lighthouseBeams.rotation.y = clock * 0.6;
  water.material.uniforms.time.value = clock * 0.6;

  sunLight.target.position.set(ship.x, 0, ship.z);
  sunLight.position.copy(sunUniforms.sunDirection.value).multiplyScalar(160).add(sunLight.target.position);
}

const post = createPostProcessing(renderer, sunUniforms);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let pixelRatio = 1;
let highQuality = true;

function resize() {
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  post.setSize();
  particles.material.uniforms.viewportScale.value = (height * pixelRatio) / 2;
}

function setQuality(high) {
  highQuality = high;
  pixelRatio = high ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
  reflectionInterval = high ? 1 : 3;
  sunLight.castShadow = high;
  post.setHighQuality(high);
  qualityButton.textContent = `Quality: ${high ? "High" : "Low"}`;
  resize();
}

function readQuality() {
  try {
    return localStorage.getItem(QUALITY_KEY) !== "low";
  } catch {
    return true;
  }
}

qualityButton.addEventListener("click", () => {
  setQuality(!highQuality);
  try {
    localStorage.setItem(QUALITY_KEY, highQuality ? "high" : "low");
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
  qualityButton.blur();
});

new ResizeObserver(resize).observe(stage);
setQuality(readQuality());

/* Lower the render resolution, then switch to Low quality, if the frame rate is poor. */
let slowFrameSum = 0;
let slowFrameCount = 0;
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
    resize();
  } else if (highQuality) {
    setQuality(false);
  }
}

let lastTime = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = (now - lastTime) / 1000;
  const dt = THREE.MathUtils.clamp(elapsed, 0, 0.05);
  lastTime = now;
  frameNumber++;

  const paused = game.state === "paused";
  if (!paused) clock += dt;
  if (game.state === "playing") {
    game.elapsed += dt;
    stepShip(dt);
    checkPickups();
    updateHud(dt);
  }
  updateScene();
  updateCamera(dt);
  if (!paused) {
    updateWake(dt, game.state === "playing");
    emitShipParticles(dt);
    particles.update(dt);
  }
  post.render(scene, camera, {
    focus: shipModel.position,
    motionBlur: game.state === "playing" && !reducedMotion,
    frameTime: dt,
  });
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

loadSky(scene)
  .then(() => {
    scene.remove(fillLight);
    if (game.state === "menu") ship.heading = headingTowardSun();
  })
  .catch((error) => console.warn("The HDRI sky could not be loaded", error));

showOverlay("Set sail", `Pick up all ${PICKUP_TOTAL} passengers as fast as you can. Follow the orange beams.`, "Set sail");
requestAnimationFrame(frame);

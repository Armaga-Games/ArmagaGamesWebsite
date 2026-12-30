import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { Water } from "three/addons/objects/Water.js";

const TEXTURE_SIZE = 256;

/* The sky loader overwrites these with the sun found in the HDRI. */
export const sunUniforms = {
  sunDirection: { value: new THREE.Vector3(-0.5, 0.45, -0.75).normalize() },
  sunColor: { value: new THREE.Color(0xffd3a1) },
};

/* ---------- Procedural noise ---------- */

function hash(x, y, seed) {
  let value = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967295;
}

/* Value noise that repeats every periodX by periodY cells, so textures tile without seams. */
function valueNoise(x, y, periodX, periodY, seed) {
  const left = Math.floor(x);
  const top = Math.floor(y);
  const blendX = THREE.MathUtils.smoothstep(x - left, 0, 1);
  const blendY = THREE.MathUtils.smoothstep(y - top, 0, 1);
  const corner = (dx, dy) => hash((left + dx) % periodX, (top + dy) % periodY, seed);
  return THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(corner(0, 0), corner(1, 0), blendX),
    THREE.MathUtils.lerp(corner(0, 1), corner(1, 1), blendX),
    blendY
  );
}

function fractalNoise(u, v, periodX, periodY, seed) {
  let total = 0;
  let amplitude = 0.5;
  for (let octave = 0; octave < 4; octave++) {
    const scale = 2 ** octave;
    total += amplitude * valueNoise(u * periodX * scale, v * periodY * scale, periodX * scale, periodY * scale, seed + octave);
    amplitude *= 0.5;
  }
  return total / 0.9375;
}

/* ---------- Texture sets ---------- */

const SURFACES = {
  sand: { period: [12, 12], bump: 2.5, shade: 0.28, roughness: [0.85, 1], seed: 11 },
  grass: { period: [16, 16], bump: 4, shade: 0.5, roughness: [0.75, 0.95], seed: 23 },
  rock: { period: [5, 5], bump: 7, shade: 0.45, roughness: [0.65, 0.95], seed: 37, ridged: true },
  paint: { period: [6, 6], bump: 0.2, shade: 0.05, roughness: [0.45, 0.6], seed: 41, occlusion: 0.15 },
  bark: { period: [16, 4], bump: 5, shade: 0.45, roughness: [0.85, 1], seed: 53, ridged: true },
};

function createDataTexture(data, colorSpace = THREE.NoColorSpace) {
  const texture = new THREE.DataTexture(data, TEXTURE_SIZE, TEXTURE_SIZE);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.colorSpace = colorSpace;
  texture.needsUpdate = true;
  return texture;
}

function createHeightField({ period, seed, ridged }) {
  const heights = new Float32Array(TEXTURE_SIZE * TEXTURE_SIZE);
  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      let height = fractalNoise(x / TEXTURE_SIZE, y / TEXTURE_SIZE, period[0], period[1], seed);
      if (ridged) height = 1 - Math.abs(height * 2 - 1);
      heights[y * TEXTURE_SIZE + x] = height;
    }
  }
  return heights;
}

function createNormalData(heights, bump) {
  const data = new Uint8Array(TEXTURE_SIZE * TEXTURE_SIZE * 4);
  const heightAt = (x, y) =>
    heights[((y + TEXTURE_SIZE) % TEXTURE_SIZE) * TEXTURE_SIZE + ((x + TEXTURE_SIZE) % TEXTURE_SIZE)];
  const normal = new THREE.Vector3();
  for (let y = 0; y < TEXTURE_SIZE; y++) {
    for (let x = 0; x < TEXTURE_SIZE; x++) {
      normal.set((heightAt(x - 1, y) - heightAt(x + 1, y)) * bump, (heightAt(x, y - 1) - heightAt(x, y + 1)) * bump, 1).normalize();
      data.set([(normal.x * 0.5 + 0.5) * 255, (normal.y * 0.5 + 0.5) * 255, (normal.z * 0.5 + 0.5) * 255, 255], (y * TEXTURE_SIZE + x) * 4);
    }
  }
  return data;
}

function createTextureSet(settings) {
  const heights = createHeightField(settings);
  const color = new Uint8Array(heights.length * 4);
  /* Ambient occlusion goes in the red channel and roughness in the green channel. */
  const occlusionRoughness = new Uint8Array(heights.length * 4);
  heights.forEach((height, index) => {
    const shade = 255 * (1 - settings.shade * (1 - height));
    color.set([shade, shade, shade, 255], index * 4);
    const occlusion = THREE.MathUtils.smoothstep(height, 0.1, 0.6) * 0.5 + 0.5;
    const roughness = THREE.MathUtils.lerp(settings.roughness[1], settings.roughness[0], height);
    occlusionRoughness.set([occlusion * 255, roughness * 255, 0, 255], index * 4);
  });
  const packed = createDataTexture(occlusionRoughness);
  return {
    map: createDataTexture(color, THREE.SRGBColorSpace),
    normalMap: createDataTexture(createNormalData(heights, settings.bump)),
    aoMap: packed,
    roughnessMap: packed,
  };
}

/* ---------- Materials ---------- */

/* Sunlight passing through thin leaves. */
function addSubsurfaceScattering(material) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, sunUniforms);
    shader.fragmentShader = "uniform vec3 sunDirection;\nuniform vec3 sunColor;\n" + shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      vec3 sunInView = normalize((viewMatrix * vec4(sunDirection, 0.0)).xyz);
      float shineThrough = pow(max(dot(-normalize(vViewPosition), sunInView), 0.0), 3.0);
      float litFromBehind = max(dot(-normal, sunInView), 0.0);
      totalEmissiveRadiance += diffuseColor.rgb * sunColor * (shineThrough * 1.4 + litFromBehind * 0.7);`
    );
  };
  material.customProgramCacheKey = () => "leaf-subsurface";
}

const textureSets = new Map();
const materials = new Map();

export function surfaceMaterial(surface, color) {
  const key = `${surface}:${color}`;
  if (materials.has(key)) return materials.get(key);

  const textureName = surface === "leaf" ? "grass" : surface;
  if (!textureSets.has(textureName)) textureSets.set(textureName, createTextureSet(SURFACES[textureName]));
  const material = new THREE.MeshStandardMaterial({
    color,
    ...textureSets.get(textureName),
    aoMapIntensity: SURFACES[textureName].occlusion ?? 1,
    roughness: 1,
    metalness: 0,
    flatShading: true,
    vertexColors: true,
  });
  if (surface === "leaf") {
    material.side = THREE.DoubleSide;
    addSubsurfaceScattering(material);
  }
  materials.set(key, material);
  return material;
}

/* Bakes ambient occlusion into vertex colors: bases and undersides receive less sky light. */
export function bakeOcclusion(geometry) {
  if (geometry.attributes.color) return geometry;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const { position, normal } = geometry.attributes;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const heightRatio = (position.getY(i) - min.y) / (max.y - min.y || 1);
    const underside = Math.max(0, -normal.getY(i));
    const light = 0.62 + 0.38 * Math.sqrt(heightRatio) - 0.2 * underside;
    colors.fill(light, i * 3, i * 3 + 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/* ---------- Soft sprites, contact shadows and light beams ---------- */

function createSoftDotTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d");
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.5, "rgba(255,255,255,0.6)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

export const softDotTexture = createSoftDotTexture();

const contactShadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const contactShadowMaterial = new THREE.MeshBasicMaterial({
  color: 0x000000,
  map: softDotTexture,
  transparent: true,
  opacity: 0.55,
  depthWrite: false,
});

export function createContactShadow(size) {
  const shadow = new THREE.Mesh(contactShadowGeometry, contactShadowMaterial);
  shadow.scale.set(size, 1, size);
  return shadow;
}

/* Two rotating cones of light from the lighthouse lamp. */
export function createLighthouseBeams() {
  const length = 55;
  const geometry = new THREE.ConeGeometry(6, length, 24, 1, true);
  geometry.translate(0, -length / 2, 0);
  geometry.rotateZ(Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: `
      varying float alongBeam;
      varying vec3 viewNormal;
      varying vec3 viewPosition;
      void main() {
        alongBeam = abs(position.x) / ${length}.0;
        viewNormal = normalMatrix * normal;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        viewPosition = mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: `
      varying float alongBeam;
      varying vec3 viewNormal;
      varying vec3 viewPosition;
      void main() {
        float core = pow(abs(dot(normalize(viewNormal), normalize(viewPosition))), 2.0);
        float fade = pow(1.0 - alongBeam, 2.0);
        gl_FragColor = vec4(1.0, 0.82, 0.5, core * fade * 0.4);
      }`,
  });
  const beams = new THREE.Group();
  const front = new THREE.Mesh(geometry, material);
  const back = new THREE.Mesh(geometry, material);
  back.rotation.y = Math.PI;
  beams.add(front, back);
  return beams;
}

/* ---------- HDRI sky ---------- */

export async function loadSky(scene) {
  const texture = await new RGBELoader().loadAsync("assets/sky.hdr");
  const { data, width, height } = texture.image;
  const maxValue = THREE.DataUtils.toHalfFloat(30);
  const horizonRow = Math.floor(height * 0.48);
  const horizon = [0, 0, 0];
  let brightest = 0;
  let sunColumn = 0;
  let sunRow = 0;

  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const index = (row * width + column) * 4;
      let brightness = 0;
      for (let channel = 0; channel < 3; channel++) {
        const value = THREE.DataUtils.fromHalfFloat(data[index + channel]);
        brightness += value;
        if (row === horizonRow) horizon[channel] += Math.min(value, 3) / width;
        /* Clamp the sun disc so reflections do not sparkle. */
        if (value > 30) data[index + channel] = maxValue;
      }
      if (brightness > brightest) {
        brightest = brightness;
        sunColumn = column;
        sunRow = row;
      }
    }
  }

  const longitude = ((sunColumn + 0.5) / width - 0.5) * Math.PI * 2;
  const latitude = (0.5 - (sunRow + 0.5) / height) * Math.PI;
  sunUniforms.sunDirection.value.set(
    Math.cos(latitude) * Math.cos(longitude),
    Math.sin(latitude),
    Math.cos(latitude) * Math.sin(longitude)
  );

  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  scene.background = texture;
  scene.environment = texture;
  scene.fog.color.setRGB(...horizon);
}

/* ---------- Water with planar reflection ---------- */

export function createWater() {
  const normals = createDataTexture(createNormalData(createHeightField({ period: [6, 6], seed: 71 }), 9));
  const water = new Water(new THREE.PlaneGeometry(1600, 1600), {
    textureWidth: 512,
    textureHeight: 512,
    waterNormals: normals,
    sunDirection: sunUniforms.sunDirection.value,
    sunColor: sunUniforms.sunColor.value,
    waterColor: 0x075566,
    distortionScale: 2.5,
    fog: true,
  });
  water.material.uniforms.size.value = 4;
  /* Light scattering through the wave crests, strongest when looking toward the sun. */
  water.material.fragmentShader = water.material.fragmentShader.replace(
    "vec3 outgoingLight = albedo;",
    `float towardSun = pow(max(dot(-eyeDirection, sunDirection), 0.0), 4.0);
    float waveSlope = 1.0 - surfaceNormal.y;
    vec3 outgoingLight = albedo + vec3(0.02, 0.4, 0.34) * waveSlope * (0.3 + towardSun * 1.8);`
  );
  water.rotation.x = -Math.PI / 2;
  water.receiveShadow = true;
  return water;
}

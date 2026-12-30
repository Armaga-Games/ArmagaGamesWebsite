import * as THREE from "three";

/* ---------- Particles ---------- */

const MAX_PARTICLES = 500;

export function createParticles() {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 3), 3);
  const colors = new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES * 4), 4);
  const sizes = new THREE.BufferAttribute(new Float32Array(MAX_PARTICLES), 1);
  geometry.setAttribute("position", positions);
  geometry.setAttribute("tint", colors);
  geometry.setAttribute("size", sizes);

  const material = new THREE.ShaderMaterial({
    uniforms: { viewportScale: { value: 400 } },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec4 tint;
      attribute float size;
      uniform float viewportScale;
      varying vec4 particleTint;
      void main() {
        particleTint = tint;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * viewportScale / -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }`,
    fragmentShader: `
      varying vec4 particleTint;
      void main() {
        float softness = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
        gl_FragColor = vec4(particleTint.rgb, particleTint.a * softness);
      }`,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  const particles = Array.from({ length: MAX_PARTICLES }, () => ({ age: 0, life: 0 }));
  let next = 0;

  function emit({ position, velocity, color, opacity, size, growth, life, gravity = 0 }) {
    Object.assign(particles[next], {
      position: position.clone(),
      velocity: velocity.clone(),
      color, opacity, size, growth, life, gravity,
      age: 0,
    });
    next = (next + 1) % MAX_PARTICLES;
  }

  function update(dt) {
    particles.forEach((particle, index) => {
      if (particle.age >= particle.life) {
        sizes.array[index] = 0;
        return;
      }
      particle.age += dt;
      particle.velocity.y -= particle.gravity * dt;
      particle.position.addScaledVector(particle.velocity, dt);
      const fade = Math.max(0, 1 - particle.age / particle.life);
      positions.setXYZ(index, particle.position.x, particle.position.y, particle.position.z);
      colors.setXYZW(index, particle.color.r, particle.color.g, particle.color.b, particle.opacity * fade);
      sizes.array[index] = particle.size + particle.growth * particle.age;
    });
    positions.needsUpdate = true;
    colors.needsUpdate = true;
    sizes.needsUpdate = true;
  }

  function clear() {
    for (const particle of particles) particle.life = 0;
  }

  return { points, material, emit, update, clear };
}

/* ---------- Screen pass: motion blur, light shafts and color grade ---------- */

const POST_FRAGMENT_SHADER = `
  uniform sampler2D colorMap;
  uniform sampler2D depthMap;
  uniform mat4 inverseViewProjection;
  uniform mat4 previousViewProjection;
  uniform vec3 focusPosition;
  uniform vec3 sunColor;
  uniform vec2 sunScreen;
  uniform float blurStrength;
  uniform float shaftStrength;
  varying vec2 vUv;

  float luminance(vec3 color) {
    return dot(color, vec3(0.2126, 0.7152, 0.0722));
  }

  vec3 motionBlur(vec3 color) {
    float depth = texture2D(depthMap, vUv).x;
    vec4 world = inverseViewProjection * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
    world /= world.w;
    vec4 previous = previousViewProjection * world;
    vec2 velocity = (vUv - (previous.xy / previous.w * 0.5 + 0.5)) * blurStrength;
    velocity *= smoothstep(16.0, 34.0, distance(world.xyz, focusPosition));
    velocity *= min(1.0, 0.025 / max(length(velocity), 0.0001));
    for (int i = 1; i < 8; i++) {
      color += texture2D(colorMap, vUv - velocity * (float(i) / 7.0)).rgb;
    }
    return color / 8.0;
  }

  /* Volumetric light: march toward the sun and gather the sky that is not blocked. */
  vec3 lightShafts() {
    vec2 stepUv = (sunScreen - vUv) / 32.0;
    vec2 sampleUv = vUv;
    float light = 0.0;
    float weight = 1.0;
    for (int i = 0; i < 32; i++) {
      sampleUv += stepUv;
      if (texture2D(depthMap, sampleUv).x > 0.9999) {
        light += clamp(luminance(texture2D(colorMap, sampleUv).rgb) - 1.2, 0.0, 4.0) * weight;
      }
      weight *= 0.95;
    }
    return sunColor * light / 32.0;
  }

  void main() {
    vec3 color = texture2D(colorMap, vUv).rgb;
    if (blurStrength > 0.0) color = motionBlur(color);
    if (shaftStrength > 0.0) color += lightShafts() * shaftStrength;

    /* Filmic tone mapping, then a teal shadow and warm highlight grade. */
    color *= 0.55;
    color = clamp((color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14), 0.0, 1.0);
    float tone = luminance(color);
    color *= mix(vec3(0.9, 1.01, 1.08), vec3(1.08, 1.0, 0.9), smoothstep(0.1, 0.8, tone));
    color = mix(vec3(luminance(color)), color, 1.12);
    color *= 1.0 - 0.35 * smoothstep(0.35, 0.85, distance(vUv, vec2(0.5)));
    gl_FragColor = vec4(pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
  }
`;

export function createPostProcessing(renderer, sunUniforms) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthTexture: new THREE.DepthTexture(1, 1),
  });
  const material = new THREE.ShaderMaterial({
    uniforms: {
      colorMap: { value: target.texture },
      depthMap: { value: target.depthTexture },
      inverseViewProjection: { value: new THREE.Matrix4() },
      previousViewProjection: { value: new THREE.Matrix4() },
      focusPosition: { value: new THREE.Vector3() },
      sunColor: sunUniforms.sunColor,
      sunScreen: { value: new THREE.Vector2() },
      blurStrength: { value: 0 },
      shaftStrength: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: POST_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
  });
  const screenScene = new THREE.Scene();
  screenScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
  const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const viewProjection = new THREE.Matrix4();
  const sunPoint = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const size = new THREE.Vector2();
  let highQuality = true;

  function setSize() {
    renderer.getDrawingBufferSize(size);
    target.setSize(size.x, size.y);
  }

  function setHighQuality(value) {
    highQuality = value;
    target.samples = value ? 4 : 0;
    target.dispose();
  }

  function render(scene, camera, { focus, motionBlur, frameTime }) {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);

    const { uniforms } = material;
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    uniforms.inverseViewProjection.value.copy(viewProjection).invert();
    uniforms.focusPosition.value.copy(focus);
    /* A fixed shutter time keeps the blur length the same at any frame rate. */
    const shutter = 0.7 * Math.min(1, 1 / 60 / Math.max(frameTime, 0.001));
    uniforms.blurStrength.value = highQuality && motionBlur ? shutter : 0;

    sunPoint.copy(sunUniforms.sunDirection.value).multiplyScalar(500).add(camera.position).project(camera);
    uniforms.sunScreen.value.set(sunPoint.x * 0.5 + 0.5, sunPoint.y * 0.5 + 0.5);
    const sunAhead = camera.getWorldDirection(facing).dot(sunUniforms.sunDirection.value);
    uniforms.shaftStrength.value = highQuality ? THREE.MathUtils.smoothstep(sunAhead, 0.2, 0.8) * 0.5 : 0;

    renderer.setRenderTarget(null);
    renderer.render(screenScene, screenCamera);
    uniforms.previousViewProjection.value.copy(viewProjection);
  }

  return { setSize, setHighQuality, render };
}

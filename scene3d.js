// 3D-фон: поле «носителей данных». Один InstancedMesh (инстансинг) и PBR-материал
// с процедурными текстурами (цвет, нормали, шероховатость, металличность), без внешних файлов.
import * as THREE from "/vendor/three.module.js";

const SIZE = 256;

function makeCanvas(draw) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  draw(canvas.getContext("2d"));
  return canvas;
}

function toTexture(canvas, isColor) {
  const texture = new THREE.CanvasTexture(canvas);
  if (isColor) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// Корпус накопителя: рамка, вентиляционные прорези, винты
function drawParts(ctx, base, frame, slot, screw) {
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.strokeStyle = frame;
  ctx.lineWidth = 14;
  ctx.strokeRect(18, 18, SIZE - 36, SIZE - 36);
  ctx.fillStyle = slot;
  for (let y = 62; y <= 176; y += 28) ctx.fillRect(52, y, 152, 11);
  ctx.fillStyle = screw;
  for (const [x, y] of [[40, 40], [216, 40], [40, 216], [216, 216]]) {
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Карта нормалей из карты высот
function normalFromHeight(height) {
  const src = height.getContext("2d").getImageData(0, 0, SIZE, SIZE).data;
  return makeCanvas((ctx) => {
    const out = ctx.createImageData(SIZE, SIZE);
    const h = (x, y) => src[(((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)) * 4] / 255;
    for (let y = 0; y < SIZE; y += 1) {
      for (let x = 0; x < SIZE; x += 1) {
        const n = new THREE.Vector3((h(x - 1, y) - h(x + 1, y)) * 3, (h(x, y + 1) - h(x, y - 1)) * 3, 1).normalize();
        const i = (y * SIZE + x) * 4;
        out.data[i] = (n.x * 0.5 + 0.5) * 255;
        out.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
        out.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
        out.data[i + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  });
}

// Окружение для отражений на металле
function makeEnvironment(renderer) {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x0b1020);
  const panel = (color, x, y, z, w, h) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    env.add(mesh);
  };
  panel(0xdbeafe, 0, 8, 0, 10, 10);
  panel(0x3b82f6, -8, 2, 2, 6, 8);
  panel(0xa78bfa, 8, 1, -3, 4, 8);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.05);
  pmrem.dispose();
  return target.texture;
}

function start() {
  const host = document.querySelector(".bg-layer");
  if (!host) return;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power" });
  } catch {
    return; // Без WebGL остаётся обычный градиентный фон
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1020);
  scene.fog = new THREE.Fog(0x0b1020, 14, 34);
  scene.environment = makeEnvironment(renderer);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 9, 14);
  camera.lookAt(0, 0, 0);

  const color = makeCanvas((ctx) => drawParts(ctx, "#8b9bb8", "#b8c6e0", "#1b2438", "#dbe4f5"));
  const height = makeCanvas((ctx) => drawParts(ctx, "#808080", "#d0d0d0", "#202020", "#ffffff"));
  const rough = makeCanvas((ctx) => drawParts(ctx, "#6a6a6a", "#3c3c3c", "#d8d8d8", "#202020"));
  const metal = makeCanvas((ctx) => drawParts(ctx, "#cccccc", "#ffffff", "#202020", "#ffffff"));

  const material = new THREE.MeshStandardMaterial({
    map: toTexture(color, true),
    normalMap: toTexture(normalFromHeight(height), false),
    roughnessMap: toTexture(rough, false),
    metalnessMap: toTexture(metal, false),
    roughness: 1,
    metalness: 1
  });

  const COLS = 22;
  const ROWS = 18;
  const blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.7, 1.1), material, COLS * ROWS);
  blocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const tints = [0xffffff, 0xffffff, 0xffffff, 0x93c5fd, 0xc4b5fd].map((c) => new THREE.Color(c));
  for (let i = 0; i < COLS * ROWS; i += 1) blocks.setColorAt(i, tints[(i * 7 + (i % 11)) % tints.length]);
  scene.add(blocks);

  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(5, 10, 6);
  scene.add(sun);

  const dummy = new THREE.Object3D();
  function draw(time) {
    const t = time * 0.001;
    let i = 0;
    for (let z = 0; z < ROWS; z += 1) {
      for (let x = 0; x < COLS; x += 1) {
        const px = (x - (COLS - 1) / 2) * 1.45;
        const pz = (z - (ROWS - 1) / 2) * 1.45;
        dummy.position.set(px, Math.sin(px * 0.35 + t * 0.7) * Math.cos(pz * 0.4 + t * 0.5) * 0.8, pz);
        dummy.updateMatrix();
        blocks.setMatrixAt(i, dummy.matrix);
        i += 1;
      }
    }
    blocks.instanceMatrix.needsUpdate = true;
    renderer.render(scene, camera);
  }

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let last = 0;
  function loop(time) {
    if (time - last < 33) return; // не более ~30 кадров в секунду, чтобы не греть телефоны
    last = time;
    draw(time);
  }
  function updateLoop() {
    renderer.setAnimationLoop(still.matches || document.hidden ? null : loop);
    if (still.matches) draw(0);
  }
  function resize() {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    draw(last);
  }

  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", updateLoop);
  still.addEventListener("change", updateLoop);
  resize();
  updateLoop();
}

start();

import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
const mode = new URLSearchParams(location.search).get("mode") || "wager";
const renderer = new T.WebGLRenderer({
  antialias: true,
  alpha: false,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
});
const stageWidth = mode === "wager" ? 1920 : 1440;
renderer.setSize(stageWidth, (stageWidth * 9) / 16);
renderer.setPixelRatio(1);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
document.body.appendChild(renderer.domElement);
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(32, 16 / 9, 0.1, 100);
const room = new RoomEnvironment(),
  pmrem = new T.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(room, 0.06).texture;
scene.environmentIntensity = 0.68;
const material = (color, roughness = 0.45, metalness = 0.12) =>
  new T.MeshStandardMaterial({ color, roughness, metalness });
const obsidian = material(0x252a40, 0.28, 0.64),
  steel = material(0xaeb6bf, 0.2, 0.85),
  cream = material(0xf7e4bb, 0.32, 0.28),
  trim = material(0x394051, 0.34, 0.52);
const group = (p) => {
  const g = new T.Group();
  p.add(g);
  return g;
};
function mesh(parent, geo, mat, x = 0, y = 0, z = 0) {
  const o = new T.Mesh(geo, mat);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  parent.add(o);
  return o;
}
function cube(p, x, y, z, w, h, d, m, r = 0.05) {
  return mesh(
    p,
    new RoundedBoxGeometry(
      w,
      h,
      d,
      2,
      Math.min(r, w * 0.45, h * 0.45, d * 0.45),
    ),
    m,
    x,
    y,
    z,
  );
}
function cylinder(p, x, y, z, r, h, m, seg = 64) {
  return mesh(p, new T.CylinderGeometry(r, r, h, seg), m, x, y, z);
}
function canvasTexture(draw, w = 512, h = w) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
// Put each object's printed surfaces in a single texture and one draw call.
// The gutter keeps neighboring atlas cells separate at lower mip levels.
function inkedSolid(geometry, surfaces, columns, rows, finish) {
  const tile = 512,
    gutter = 10,
    size = tile - 2 * gutter;
  const map = canvasTexture(
    (ctx) => {
      for (const [i, surface] of surfaces.entries()) {
        const x = (i % columns) * tile,
          y = Math.floor(i / columns) * tile;
        ctx.fillStyle = finish.base;
        ctx.fillRect(x, y, tile, tile);
        if (surface)
          ctx.drawImage(surface.image, x + gutter, y + gutter, size, size);
      }
    },
    columns * tile,
    rows * tile,
  );
  const solid = geometry.index ? geometry.toNonIndexed() : geometry;
  const uv = solid.getAttribute("uv");
  for (const { start, count, materialIndex } of solid.groups) {
    const x = (materialIndex % columns) * tile + gutter;
    const y = (rows - 1 - Math.floor(materialIndex / columns)) * tile + gutter;
    for (let i = start; i < start + count; i++) {
      uv.setXY(
        i,
        (x + uv.getX(i) * size) / (columns * tile),
        (y + uv.getY(i) * size) / (rows * tile),
      );
    }
  }
  solid.clearGroups();
  const object = new T.Mesh(
    solid,
    new T.MeshStandardMaterial({
      map,
      roughness: finish.roughness,
      metalness: finish.metalness,
    }),
  );
  object.castShadow = true;
  return object;
}
function printed(p, x, y, z, w, h, tex) {
  const m = new T.MeshStandardMaterial({
    map: tex,
    roughness: 0.61,
    metalness: 0.06,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const o = mesh(p, new T.PlaneGeometry(w, h), m, x, y, z);
  o.rotation.x = -Math.PI / 2;
  o.castShadow = false;
  return o;
}
function lamp(color, x, y, z, power, shadow = false) {
  const l = new T.DirectionalLight(color, power);
  l.position.set(x, y, z);
  scene.add(l);
  if (shadow) {
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    Object.assign(l.shadow.camera, {
      left: -12,
      right: 12,
      top: 12,
      bottom: -12,
    });
    l.shadow.normalBias = 0.016;
    l.shadow.bias = -0.0002;
    l.shadow.radius = 4;
  }
}
lamp(0xffddaf, -4, 12, 5, 3, true);
lamp(0x9bbaff, 7, 7, -9, 3);
lamp(0xffac91, -8, 4, -4, 1.3);
scene.add(new T.HemisphereLight(0xdce4ff, 0x493731, 0.85));
function dots(ctx, w, h, alpha = 0.12) {
  let n = 7;
  const rand = () => (n = (n * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let j = 0; j < (w * h) / 12; j++) {
    ctx.fillStyle =
      rand() > 0.5
        ? "rgba(255,255,240," + alpha * rand() + ")"
        : "rgba(0,0,0," + alpha * rand() + ")";
    ctx.fillRect(rand() * w, rand() * h, 1.3, 1.3);
  }
}
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const sat = (x) => Math.max(0, Math.min(1, x));
const move = (t, a, b) => smooth((t - a) / (b - a));
let animate;
if (mode === "wager") {
  scene.background = new T.Color(0x173530);
  scene.fog = new T.FogExp2(0x132d28, 0.025);
  const cloth = canvasTexture((c, w, h) => {
    c.fillStyle = "#18473b";
    c.fillRect(0, 0, w, h);
    dots(c, w, h, 0.045);
    c.strokeStyle = "#d0a56c";
    c.lineWidth = 2;
    for (const r of [695, 708, 1070, 1085]) {
      c.beginPath();
      c.arc(w * 0.52, h * 0.4, r, 0, Math.PI * 2);
      c.stroke();
    }
    c.lineWidth = 2;
    c.setLineDash([6, 9]);
    c.beginPath();
    c.arc(w * 0.52, h * 0.4, 680, 0, Math.PI * 2);
    c.stroke();
    c.setLineDash([]);
    c.font = "500 40px serif";
    c.textAlign = "center";
    c.fillStyle = "#dfc293";
    for (let i = 0; i < 3; i++) {
      const x = 595 + i * 440,
        y = 1015;
      c.strokeRect(x - 192, y - 113, 384, 233);
      c.fillText(["审 核", "打 款", "异 常"][i], x, y + 87);
    }
    c.font = "700 52px serif";
    c.fillText("THE WAGER", w * 0.47, h * 0.2);
    c.font = "22px monospace";
    c.fillText("D E V E L O P M E N T   T I M E", w * 0.47, h * 0.24);
  }, 2048);
  const table = mesh(
    scene,
    new T.PlaneGeometry(28, 28),
    new T.MeshStandardMaterial({ map: cloth, roughness: 0.98 }),
    0,
    0,
    0,
  );
  table.rotation.x = -Math.PI / 2;
  table.castShadow = false;
  camera.near = 1.25;
  camera.far = 36;
  // Ink and edge inserts share the chip surface. Each chip has exactly one closed mesh.
  function chip(color) {
    const face = canvasTexture((ctx, w) => {
      const center = w / 2;
      const disk = (radius, ink) => {
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(center, center, radius, 0, Math.PI * 2);
        ctx.fill();
      };
      disk(center * 1.05, color);
      for (let i = 0; i < 10; i++) {
        ctx.save();
        ctx.translate(center, center);
        ctx.rotate((i * Math.PI) / 5);
        ctx.fillStyle = "#f5e4c5";
        ctx.fillRect(-21, -center, 42, 33);
        ctx.restore();
      }
      disk(center * 0.77, "#cca066");
      disk(center * 0.741, color);
      disk(center * 0.658, "#f2e3c6");
      ctx.fillStyle = "#273344";
      ctx.textAlign = "center";
      ctx.font = "bold 79px sans-serif";
      ctx.fillText("工时", center, center + 13);
      ctx.font = "bold 26px monospace";
      ctx.fillText("DEV HOURS", center, center + 70);
    }, 512);
    const rim = canvasTexture(
      (ctx, w, h) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#f5e4c5";
        for (let i = 0; i < 10; i++) ctx.fillRect((i * w) / 10 - 12, 0, 26, h);
        ctx.fillRect(w - 12, 0, 12, h);
      },
      1024,
      64,
    );
    return inkedSolid(
      new T.CylinderGeometry(0.685, 0.685, 0.15, 72),
      [rim, face, face],
      2,
      2,
      { base: color, roughness: 0.6, metalness: 0.08 },
    );
  }
  const chipRed = chip("#B74739"),
    chipBlue = chip("#364264"),
    chipMint = chip("#386F64");
  const chips = [];
  const piles = [
    [-1.35, -0.6, 5, chipBlue],
    [0.14, -0.65, 9, chipRed],
    [-0.48, 0.69, 4, chipMint],
    [1.78, -1.28, 3, chipBlue],
  ];
  piles.forEach(([x, z, num, design], pi) => {
    for (let i = 0; i < num; i++) {
      const g = design.clone();
      g.rotation.y = i * 0.39 + pi;
      scene.add(g);
      chips.push({
        g,
        x: x + 0.018 * Math.sin(i * 6),
        z: z + 0.016 * Math.cos(i * 3),
        y: 0.082 + i * 0.161,
        delay: 0.2 + pi * 0.48 + i * 0.145,
      });
    }
  });
  const coords = [
    [[0, 0]],
    [
      [-1, -1],
      [1, 1],
    ],
    [
      [-1, -1],
      [0, 0],
      [1, 1],
    ],
    [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ],
    [
      [-1, -1],
      [1, -1],
      [0, 0],
      [-1, 1],
      [1, 1],
    ],
    [
      [-1, -1],
      [1, -1],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [1, 1],
    ],
  ];
  const dieFaces = [1, 4, 2, 3, 0, 5].map((index) => {
    const map = canvasTexture((ctx, w) => {
      ctx.fillStyle = "#F1DEBF";
      ctx.fillRect(0, 0, w, w);
      ctx.fillStyle = index === 0 ? "#B5372D" : "#252A3A";
      for (const [x, y] of coords[index]) {
        ctx.beginPath();
        ctx.arc(
          w * (0.5 + x * 0.245),
          w * (0.5 + y * 0.245),
          w * (index === 0 ? 0.098 : 0.069),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    });
    return map;
  });
  const die = inkedSolid(
    new RoundedBoxGeometry(1.02, 1.02, 1.02, 3, 0.13),
    dieFaces,
    3,
    2,
    { base: "#F1DEBF", roughness: 0.38, metalness: 0.035 },
  );
  scene.add(die);
  const back = canvasTexture(
    (c, w, h) => {
      c.fillStyle = "#e8dec8";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#383f65";
      c.lineWidth = 8;
      c.strokeRect(13, 13, w - 26, h - 26);
      c.textAlign = "center";
      c.fillStyle = "#a9422e";
      c.font = "bold 85px serif";
      c.fillText("?", w / 2, h * 0.5);
      c.font = "bold 31px sans-serif";
      c.fillStyle = "#21273a";
      c.fillText("何时退款", w / 2, h * 0.71);
    },
    256,
    360,
  );
  const card = inkedSolid(
    new T.BoxGeometry(1.58, 0.036, 2.18),
    [null, null, back, null, null, null],
    3,
    2,
    { base: "#e8dec8", roughness: 0.88, metalness: 0.04 },
  );
  card.position.set(-2.7, 0.037, -2.42);
  card.rotation.y = -0.23;
  card.castShadow = true;
  scene.add(card);
  animate = (t) => {
    chips.forEach(({ g, x, z, y, delay }) => {
      const lift = Math.pow(1 - sat((t - delay) / 0.77), 1.8);
      // Higher chips always have greater elevation, including during the landing.
      g.position.set(x + lift * 0.2, y + lift * 2.55, z + lift * 0.23);
      g.rotation.z = lift * 0.21;
      g.visible = t >= delay;
    });
    const u = sat((t - 2.65) / 2.08);
    die.visible = t >= 2.65;
    die.position.set(
      3.25 - u * 1.24,
      0.52 +
        Math.sin(u * Math.PI) * 1.75 +
        Math.abs(Math.sin(u * 3 * Math.PI)) * (1 - u) * 0.85,
      2.4 - u * 1.42,
    );
    die.rotation.set(
      Math.PI * (2 + Math.pow(1 - u, 1.8) * 2),
      0.31 + Math.pow(1 - u, 2) * 6,
      Math.PI / 2 + Math.pow(1 - u, 1.7) * 6,
    );
    const pan = move(t, 0, 8.2);
    camera.position.set(5.1 - pan * 1.65, 5.15 + pan * 0.5, 7.55 + pan * 0.35);
    camera.lookAt(-0.4 + pan * 0.25, 0.37, 0);
    camera.fov = 33 - pan * 3.2;
    camera.updateProjectionMatrix();
  };
} else {
  scene.background = new T.Color(0x151a2a);
  scene.fog = new T.FogExp2(0x161b2b, 0.032);
  const floor = mesh(
    scene,
    new T.PlaneGeometry(80, 80),
    material(0x282c41, 0.78, 0.15),
  );
  floor.rotation.x = -Math.PI / 2;
  const rig = group(scene),
    sage = material(0x68847e, 0.32, 0.68),
    enamel = material(0x8d9cab, 0.28, 0.66),
    brass = material(0xca9969, 0.3, 0.78);
  cube(rig, 0, 0.24, 0.05, 8.7, 0.48, 4.6, obsidian, 0.18);
  cube(rig, 0, 0.51, 0.03, 8.42, 0.13, 4.37, steel, 0.06);
  cube(rig, 0, 0.61, 0, 8.0, 0.16, 4.06, trim, 0.05);
  for (const x of [
    -3.1, -2.56, -2.02, -1.48, -0.94, -0.4, 0.14, 0.68, 1.22, 1.76, 2.3, 2.84,
    3.38,
  ]) {
    const roller = cylinder(rig, x, 0.75, 0, 0.19, 2.98, steel, 28);
    roller.rotation.x = Math.PI / 2;
  }
  for (const z of [-1.78, 1.78]) {
    cube(rig, 0, 0.84, z, 8.12, 0.34, 0.29, obsidian, 0.05);
    cube(rig, 0, 1.025, z, 7.82, 0.04, 0.075, brass, 0.015);
  }
  for (const z of [-1.62, 1.62]) {
    cube(rig, 0.33, 1.85, z, 0.71, 2, 0.51, enamel, 0.085);
    cube(rig, 0.31, 1.87, z + 0.025, 0.35, 1.85, 0.55, obsidian, 0.04);
    for (const x of [-0.12, 0.78]) {
      const rod = cylinder(rig, x, 1.89, z, 0.085, 1.85, brass, 30);
      cylinder(rig, x, 1.06, z, 0.14, 0.18, steel, 32);
      cylinder(rig, x, 2.69, z, 0.14, 0.18, steel, 32);
    }
  }
  cube(rig, 0.32, 2.91, 0, 1.61, 0.58, 4.04, enamel, 0.12);
  cube(rig, 0.32, 3.24, 0, 1.49, 0.1, 3.88, trim, 0.05);
  for (let i = 0; i < 14; i++)
    cube(
      rig,
      0.33,
      3.301,
      -1.49 + i * 0.229,
      0.95,
      0.035,
      0.076,
      obsidian,
      0.012,
    );
  const platen = group(rig);
  cube(platen, 0.32, 2.31, 0, 1.24, 0.35, 2.88, brass, 0.07);
  cube(platen, 0.32, 2.07, 0, 1.44, 0.13, 3.05, obsidian, 0.04);
  const beacon = new T.MeshStandardMaterial({
    color: 0xf09b43,
    emissive: 0xf09b43,
    emissiveIntensity: 1,
  });
  cube(rig, -0.495, 2.91, 0, 0.034, 0.12, 2.92, beacon, 0.02);
  cube(rig, 0.31, 2.92, 2.026, 1.13, 0.12, 0.035, beacon, 0.02);
  const light = new T.PointLight(0xff724c, 7, 5);
  light.position.set(0.24, 1.9, 0.2);
  rig.add(light);
  function cartridge(number, tint, label) {
    const p = group(rig);
    cube(p, 0, 0, 0, 2.05, 0.18, 1.24, material(tint, 0.39, 0.42), 0.09);
    const film = canvasTexture(
      (c, w, h) => {
        c.fillStyle = "#f8eee0";
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#283144";
        c.fillRect(0, 0, 24, h);
        c.fillStyle = "#38435b";
        c.font = "bold 29px monospace";
        c.fillText("CEP / SOURCE 0" + number, 45, 58);
        c.font = "bold 50px sans-serif";
        c.fillText(label, 42, 150);
        c.strokeStyle = "#a1a5a3";
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(42, 185);
        c.lineTo(w - 25, 185);
        c.stroke();
        c.fillStyle = "#26374b";
        for (let i = 0; i < 58; i++)
          c.fillRect(43 + i * 6.8, 214, 1 + ((i * 7) % 4), 38);
      },
      512,
      277,
    );
    printed(p, 0, 0.098, 0, 1.92, 1.04, film);
    return p;
  }
  const accept = mode === "accept",
    a = cartridge(1, 0x677a84, "产品稿"),
    b = cartridge(2, 0xaf6c58, "旧规则"),
    out = cartridge(3, 0x527b6e, "已编译");
  const scan = cube(
    rig,
    -1.1,
    1.17,
    0,
    0.046,
    0.02,
    3.19,
    new T.MeshBasicMaterial({ color: 0xffcb96 }),
    0.01,
  );
  for (const x of [-3.85, 3.85])
    for (const z of [-1.95, 1.95]) {
      cylinder(rig, x, 0.72, z, 0.09, 0.05, steel, 20);
    }
  animate = (t) => {
    const feed = move(t, 0.25, 3.1),
      press = move(t, 2.7, 3.8),
      lift = move(t, 4.5, 5.8);
    a.position.set(-4.25 + feed * 4.21, 1.065, -0.76);
    b.position.set(-5.55 + move(t, 0.75, 3.6) * 5.53, 1.068, 0.78);
    a.rotation.y = (1 - feed) * 0.08;
    b.rotation.y = (1 - feed) * -0.12;
    platen.position.y = -0.8 * press + (accept ? 0.8 * lift : 0);
    scan.position.x = -3.1 + 2.75 * move(t, 0.65, 2.95);
    scan.visible = t < 3.7;
    const alert = move(t, 3.4, 3.85);
    const tint = new T.Color(0xe0ac62).lerp(
      new T.Color(accept ? 0x68d5a1 : 0xff5134),
      alert,
    );
    beacon.color.copy(tint);
    beacon.emissive.copy(tint);
    beacon.emissiveIntensity = 1.0 + alert * (0.6 + 0.4 * Math.cos(t * 7));
    light.color.copy(tint);
    out.visible = accept && t > 4.95;
    out.position.set(0.2 + move(t, 4.95, 7) * 2.9, 1.21, 0);
    const k = move(t, 0, 8);
    camera.position.set(-7.8 + 2.05 * k, 6.3 + 0.58 * k, 9.45 - 0.42 * k);
    camera.lookAt(-0.35 + 0.55 * k, 1.28, 0);
    camera.fov = 32.5 - 1.4 * k;
    camera.updateProjectionMatrix();
  };
}
window.drawFrame = (t) => {
  animate(t);
  renderer.render(scene, camera);
  if (mode === "wager") renderer.getContext().finish();
  const captureType = mode === "wager" ? "image/png" : "image/jpeg";
  return renderer.domElement.toDataURL(captureType, 0.94).split(",")[1];
};
window.drawFrame(0);
window.ready = true;

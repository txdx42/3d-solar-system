(() => {
  const canvas = document.getElementById("space");
  const labelsRoot = document.getElementById("labels");
  const boot = document.getElementById("boot");
  const bootText = document.getElementById("boot-text");
  const listEl = document.getElementById("bodies");
  const card = document.getElementById("card");
  const speedEl = document.getElementById("speed");
  const speedLabel = document.getElementById("speed-label");
  const pauseAllBtn = document.getElementById("pause-all");
  const labelsEl = document.getElementById("show-labels");
  const orbitsEl = document.getElementById("show-orbits");
  const timeStatus = document.getElementById("time-status");
  const focusStatus = document.getElementById("focus-status");

  if (typeof THREE === "undefined") {
    if (bootText) bootText.textContent = "三维库未就绪。请确认 vendor/three.r160.min.js 后刷新。 / Three.js missing.";
    return;
  }

  const DEG = Math.PI / 180;
  const TWO_PI = Math.PI * 2;
  const CATALOG = (window.SOLAR && window.SOLAR.bodies) || [];
  const byId = Object.fromEntries(CATALOG.map((b) => [b.id, b]));

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0x03050c, 1);
  if (renderer.outputColorSpace !== undefined) renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (THREE.ACESFilmicToneMapping !== undefined) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, 1, 0.15, 900);
  camera.up.set(0, 1, 0);

  const clock = { last: performance.now(), simDays: 0 };
  const state = {
    globalPaused: false,
    speed: 16,
    showLabels: true,
    showOrbits: true,
    focusId: "sun",
    theta: 0.62,
    phi: 1.12,
    radius: 100,
    destRadius: 100,
    target: new THREE.Vector3(),
    destTarget: new THREE.Vector3(),
    dragging: false,
    moved: false,
    px: 0,
    py: 0,
    hoverId: null,
    hashReady: false
  };

  const runtime = new Map();
  const pickables = [];
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const camDir = new THREE.Vector3();
  const tmp = new THREE.Vector3();

  scene.add(new THREE.AmbientLight(0x7a849c, 0.12));
  scene.add(new THREE.HemisphereLight(0x8e98b4, 0x0a080c, 0.18));
  const sunLight = new THREE.PointLight(0xfff2d4, 2.7, 0, 0);
  scene.add(sunLight);
  if (renderer.toneMappingExposure !== undefined) renderer.toneMappingExposure = 1.18;

  function say(msg) {
    if (bootText) bootText.textContent = msg;
  }

  function hash3(ix, iy, iz) {
    let n = ix * 374761393 + iy * 668265263 + iz * 1274126177;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function fade(t) {
    return t * t * (3 - 2 * t);
  }

  function noise3(x, y, z) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = fade(x - ix);
    const fy = fade(y - iy);
    const fz = fade(z - iz);
    const n000 = hash3(ix, iy, iz);
    const n100 = hash3(ix + 1, iy, iz);
    const n010 = hash3(ix, iy + 1, iz);
    const n110 = hash3(ix + 1, iy + 1, iz);
    const n001 = hash3(ix, iy, iz + 1);
    const n101 = hash3(ix + 1, iy, iz + 1);
    const n011 = hash3(ix, iy + 1, iz + 1);
    const n111 = hash3(ix + 1, iy + 1, iz + 1);
    const nx00 = n000 + (n100 - n000) * fx;
    const nx10 = n010 + (n110 - n010) * fx;
    const nx01 = n001 + (n101 - n001) * fx;
    const nx11 = n011 + (n111 - n011) * fx;
    const nxy0 = nx00 + (nx10 - nx00) * fy;
    const nxy1 = nx01 + (nx11 - nx01) * fy;
    return nxy0 + (nxy1 - nxy0) * fz;
  }

  function fbm(x, y, z, oct) {
    let s = 0;
    let a = 0.5;
    let f = 1;
    for (let i = 0; i < oct; i++) {
      s += a * noise3(x * f, y * f, z * f);
      f *= 2;
      a *= 0.5;
    }
    return s;
  }

  function sph(u, v) {
    const lon = u * TWO_PI;
    const lat = (0.5 - v) * Math.PI;
    const cl = Math.cos(lat);
    return [cl * Math.cos(lon), Math.sin(lat), cl * Math.sin(lon)];
  }

  function finishTex(tex, srgb) {
    if (tex.colorSpace !== undefined) {
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    }
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  function canvasTex(w, h, paint, srgb) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    paint(c.getContext("2d"), w, h);
    return finishTex(new THREE.CanvasTexture(c), srgb);
  }

  function texFromImage(img, w, h, srgb) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").putImageData(img, 0, 0);
    return finishTex(new THREE.CanvasTexture(c), srgb);
  }

  function paintPlanet(id) {
    const w = id === "sun" || id === "earth" || id === "jupiter" ? 512 : 384;
    const h = w / 2;
    const img = new ImageData(w, h);
    const bimg = new ImageData(w, h);
    const simg = new ImageData(w, h);
    const d = img.data;
    const bd = bimg.data;
    const sd = simg.data;
    for (let y = 0; y < h; y++) {
        const v = y / (h - 1);
        const lat = (0.5 - v) * Math.PI;
        for (let x = 0; x < w; x++) {
          const u = x / w;
          const p = sph(u, v);
          const n = fbm(p[0] * 2.2, p[1] * 2.2, p[2] * 2.2, 4);
          const n2 = fbm(p[0] * 5.5 + 9, p[1] * 5.5, p[2] * 5.5 - 3, 3);
          let r = 20, g = 20, b = 24;
          let ht = 0.45 + n * 0.2;
          let sp = 0.12;

          if (id === "sun") {
            const heat = 0.72 + n * 0.28;
            const spot = n2 > 0.78 ? 0.82 : 1;
            r = (255 * heat * spot) | 0;
            g = (196 * heat * spot) | 0;
            b = (70 * heat + 18) | 0;
            ht = heat;
            sp = 0;
          } else if (id === "mercury") {
            const crater = n2 > 0.72 ? 0.55 : 1;
            const c = (110 + n * 90) * crater;
            r = c | 0; g = (c * 0.92) | 0; b = (c * 0.82) | 0;
            ht = n * 0.55 + (n2 > 0.72 ? 0.12 : 0.48);
            sp = 0.1;
          } else if (id === "venus") {
            const swirl = n * 0.65 + Math.sin(lat * 3 + n2 * 8) * 0.08;
            r = (210 + swirl * 40) | 0;
            g = (170 + swirl * 30) | 0;
            b = (90 + swirl * 20) | 0;
            ht = 0.42 + swirl * 0.18;
            sp = 0.18;
          } else if (id === "earth") {
            const height = n * 0.7 + n2 * 0.3;
            const ice = Math.abs(lat) > 1.22 || (Math.abs(lat) > 1.05 && height > 0.55);
            const land = height > 0.52;
            if (ice) {
              r = 236; g = 244; b = 250;
              ht = 0.5 + n * 0.12;
              sp = 0.55;
            } else if (land) {
              const green = 110 + n2 * 90;
              r = (110 + n * 60) | 0;
              g = green | 0;
              b = (70 + n * 36) | 0;
              if (n2 < 0.38) { r = 214; g = 196; b = 140; }
              ht = 0.58 + n * 0.38;
              sp = 0.06;
            } else {
              const deep = 0.55 + n * 0.35;
              r = (10 + 20 * deep) | 0;
              g = (50 + 70 * deep) | 0;
              b = (120 + 90 * deep) | 0;
              ht = 0.16 + n * 0.1;
              sp = 0.92;
            }
          } else if (id === "moon") {
            const crater = n2 > 0.7 ? 0.58 : 1;
            const c = (130 + n * 80) * crater;
            r = c | 0; g = (c * 0.98) | 0; b = (c * 0.94) | 0;
            ht = n * 0.5 + (n2 > 0.7 ? 0.1 : 0.5);
            sp = 0.08;
          } else if (id === "mars") {
            const ice = Math.abs(lat) > 1.28;
            const dark = n < 0.38;
            if (ice) { r = 230; g = 236; b = 240; ht = 0.48; sp = 0.45; }
            else if (dark) { r = 110; g = 52; b = 32; ht = 0.28 + n * 0.2; sp = 0.1; }
            else {
              r = (180 + n2 * 50) | 0;
              g = (70 + n * 40) | 0;
              b = (40 + n * 16) | 0;
              ht = 0.4 + n * 0.45;
              sp = 0.12;
            }
          } else if (id === "jupiter") {
            const band = 0.5 + 0.5 * Math.sin(lat * 10 + n * 3.5);
            const spot = Math.exp(-((u - 0.62) * (u - 0.62) * 90 + (v - 0.58) * (v - 0.58) * 140));
            r = (170 + band * 70 + n2 * 20 + spot * 70) | 0;
            g = (130 + band * 40 + n * 20 + spot * 10) | 0;
            b = (90 + band * 20 - spot * 20) | 0;
            ht = 0.38 + band * 0.28 + n2 * 0.12;
            sp = 0.28 + band * 0.12;
          } else if (id === "saturn") {
            const band = 0.5 + 0.5 * Math.sin(lat * 12 + n * 2);
            r = (210 + band * 30 + n2 * 10) | 0;
            g = (185 + band * 25) | 0;
            b = (130 + band * 15) | 0;
            ht = 0.4 + band * 0.22;
            sp = 0.26;
          } else if (id === "uranus") {
            const band = 0.15 * Math.sin(lat * 6 + n * 2);
            r = (140 + n * 20 + band * 20) | 0;
            g = (210 + n * 20) | 0;
            b = (210 + n2 * 25) | 0;
            ht = 0.46 + n * 0.1;
            sp = 0.62;
          } else if (id === "neptune") {
            const spot = Math.exp(-((u - 0.4) * (u - 0.4) * 70 + (v - 0.48) * (v - 0.48) * 90));
            r = (40 + n * 20 + spot * 10) | 0;
            g = (70 + n2 * 30) | 0;
            b = (180 + n * 50 - spot * 40) | 0;
            ht = 0.44 + n * 0.14 - spot * 0.08;
            sp = 0.7;
          } else if (id === "pluto") {
            const heart = Math.exp(-((u - 0.48) * (u - 0.48) * 55 + (v - 0.46) * (v - 0.46) * 40));
            r = (180 + n * 30 + heart * 50) | 0;
            g = (140 + n2 * 25 + heart * 20) | 0;
            b = (120 + n * 15) | 0;
            ht = 0.38 + n * 0.3 + heart * 0.12;
            sp = 0.16 + heart * 0.2;
          }
          const i = (y * w + x) * 4;
          d[i] = Math.max(0, Math.min(255, r));
          d[i + 1] = Math.max(0, Math.min(255, g));
          d[i + 2] = Math.max(0, Math.min(255, b));
          d[i + 3] = 255;
          const hv = Math.max(0, Math.min(255, (ht * 255) | 0));
          bd[i] = hv; bd[i + 1] = hv; bd[i + 2] = hv; bd[i + 3] = 255;
          const sv = Math.max(0, Math.min(255, (sp * 255) | 0));
          sd[i] = sv; sd[i + 1] = sv; sd[i + 2] = sv; sd[i + 3] = 255;
        }
      }
    return {
      map: texFromImage(img, w, h, true),
      bump: texFromImage(bimg, w, h, false),
      spec: texFromImage(simg, w, h, false)
    };
  }

  function paintClouds() {
    return canvasTex(384, 192, (ctx) => {
      const img = ctx.createImageData(384, 192);
      const d = img.data;
      for (let y = 0; y < 192; y++) {
        for (let x = 0; x < 384; x++) {
          const p = sph(x / 384, y / 191);
          const n = fbm(p[0] * 3.4 + 4, p[1] * 3.4, p[2] * 3.4, 4);
          const a = n > 0.58 ? (n - 0.58) * 420 : 0;
          const i = (y * 384 + x) * 4;
          d[i] = 245; d[i + 1] = 248; d[i + 2] = 255; d[i + 3] = Math.min(210, a);
        }
      }
      ctx.putImageData(img, 0, 0);
    }, true);
  }

  function paintRings(tint, kind) {
    const size = 640;
    return canvasTex(size, size, (ctx, w, h) => {
      const img = ctx.createImageData(w, h);
      const d = img.data;
      const cx = (w - 1) * 0.5;
      const cy = (h - 1) * 0.5;
      const maxR = Math.min(cx, cy);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const t = Math.hypot(x - cx, y - cy) / maxR;
          let a = 0;
          if (kind === "saturn") {
            if (t > 0.50 && t < 0.998) {
              a = 120;
              if (t < 0.56) a = 36;
              else if (t < 0.70) a = 150;
              else if (t < 0.84) a = 230;
              else if (t < 0.875) a = 10;
              else if (t < 0.96) a = 185;
              else if (t < 0.974) a = 16;
              else a = 95;
              if (t > 0.918 && t < 0.932) a = 22;
              a *= 0.8 + 0.2 * Math.sin(t * 210);
            }
          } else if (t > 0.64 && t < 0.97) {
            a = 55 + 25 * Math.sin(t * 48);
            if (t > 0.80 && t < 0.83) a = 8;
          }
          const i = (y * w + x) * 4;
          d[i] = tint[0];
          d[i + 1] = tint[1];
          d[i + 2] = tint[2];
          d[i + 3] = Math.max(0, Math.min(255, a | 0));
        }
      }
      ctx.putImageData(img, 0, 0);
    }, true);
  }

  function wrapAngle(a) {
    a %= TWO_PI;
    if (a < 0) a += TWO_PI;
    return a;
  }

  function keplerE(M, e) {
    let E = M;
    for (let k = 0; k < 7; k++) {
      E = E - (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    }
    return E;
  }

  function orbitPoint(body, M, out) {
    const a = body.a;
    const e = body.e;
    const i = body.i * DEG;
    const lan = body.lan * DEG;
    const argp = body.argp * DEG;
    const E = keplerE(M, e);
    const nu = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
    const r = a * (1 - e * Math.cos(E));
    const cw = Math.cos(argp + nu);
    const sw = Math.sin(argp + nu);
    const ci = Math.cos(i);
    const si = Math.sin(i);
    const cO = Math.cos(lan);
    const sO = Math.sin(lan);
    out.set(
      r * (cO * cw - sO * sw * ci),
      r * (sw * si),
      r * (sO * cw + cO * sw * ci)
    );
    return out;
  }

  function makeOrbitLine(body) {
    const pts = [];
    const n = 220;
    const scratch = { a: body.a, e: body.e, i: body.i, lan: body.lan, argp: body.argp };
    for (let k = 0; k <= n; k++) {
      const M = (k / n) * TWO_PI;
      pts.push(orbitPoint(scratch, M, new THREE.Vector3()).clone());
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(body.color),
      transparent: true,
      opacity: body.parent ? 0.06 : 0.09,
      depthWrite: false
    });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    return line;
  }

  function sunMaterial(map) {
    return new THREE.ShaderMaterial({
      uniforms: { map: { value: map } },
      vertexShader: [
        "varying vec2 vUv;",
        "varying vec3 vN;",
        "varying vec3 vV;",
        "void main(){",
        " vUv = uv;",
        " vec4 mv = modelViewMatrix * vec4(position, 1.0);",
        " vN = normalize(normalMatrix * normal);",
        " vV = normalize(-mv.xyz);",
        " gl_Position = projectionMatrix * mv;",
        "}"
      ].join("\n"),
      fragmentShader: [
        "uniform sampler2D map;",
        "varying vec2 vUv;",
        "varying vec3 vN;",
        "varying vec3 vV;",
        "void main(){",
        " vec3 col = texture2D(map, vUv).rgb;",
        " float ndv = max(dot(normalize(vN), normalize(vV)), 0.0);",
        " float limb = 0.28 + 0.82 * pow(ndv, 0.52);",
        " gl_FragColor = vec4(col * limb * 1.22, 1.0);",
        "}"
      ].join("\n")
    });
  }

  function circlePointTex() {
    return canvasTex(64, 64, (ctx) => {
      const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.45, "rgba(255,255,255,0.65)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }, true);
  }

  const pointSprite = circlePointTex();

  function makeStars(count, radius, size) {
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = Math.random();
      const v = Math.random();
      const th = u * TWO_PI;
      const ph = Math.acos(2 * v - 1);
      const r = radius * (0.82 + Math.random() * 0.18);
      arr[i * 3] = r * Math.sin(ph) * Math.cos(th);
      arr[i * 3 + 1] = r * Math.cos(ph);
      arr[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    return new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: pointSprite,
        color: 0xd5e6ff,
        size,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        sizeAttenuation: true,
        alphaTest: 0.02
      })
    );
  }

  function makeBelt() {
    const count = 900;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = 44.2 + Math.random() * 9.6;
      const e = Math.random() * 0.1;
      const M = Math.random() * TWO_PI;
      const iDeg = (Math.random() - 0.5) * 10;
      const fake = { a, e, i: iDeg, lan: Math.random() * 360, argp: Math.random() * 360 };
      orbitPoint(fake, M, tmp);
      arr[i * 3] = tmp.x;
      arr[i * 3 + 1] = tmp.y;
      arr[i * 3 + 2] = tmp.z;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    const belt = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: pointSprite,
        color: 0xc8b89a,
        size: 0.09,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        sizeAttenuation: true,
        alphaTest: 0.04
      })
    );
    belt.frustumCulled = false;
    return belt;
  }

  say("绘制恒星与行星… / Painting the star and planets…");

  const cloudTex = paintClouds();

  const skyStars = makeStars(4200, 380, 0.42);
  const nearStars = makeStars(700, 220, 0.55);
  scene.add(skyStars);
  scene.add(nearStars);

  const belt = makeBelt();
  scene.add(belt);

  function segs(body) {
    if (body.id === "earth" || body.id === "jupiter" || body.id === "saturn") return 96;
    if (body.radius > 2) return 80;
    return 64;
  }

  const BUMP = {
    mercury: 0.07, venus: 0.014, earth: 0.048, moon: 0.078,
    mars: 0.062, jupiter: 0.026, saturn: 0.018, uranus: 0.012,
    neptune: 0.014, pluto: 0.055
  };
  const SHINE = {
    earth: 46, neptune: 52, uranus: 48, jupiter: 28, saturn: 24,
    venus: 18, mercury: 11, moon: 8, mars: 13, pluto: 15
  };
  const SPEC_COL = {
    earth: 0x8ec8ff, neptune: 0xb8d8ff, uranus: 0xc4f0ee,
    jupiter: 0xffe2b0, saturn: 0xffecc0, venus: 0xffd9a0
  };

  CATALOG.forEach((body) => {
    say("生成 " + body.name + " / Shaping " + body.nameEn + "…");
    const root = new THREE.Group();
    const tilt = new THREE.Group();
    tilt.rotation.z = body.tilt * DEG;
    const spin = new THREE.Group();
    root.add(tilt);
    tilt.add(spin);

    const surf = paintPlanet(body.id);
    const map = surf.map;
    let mesh;
    if (body.kind === "star") {
      mesh = new THREE.Mesh(
        new THREE.SphereGeometry(body.radius, 96, 96),
        sunMaterial(map)
      );
    } else {
      mesh = new THREE.Mesh(
        new THREE.SphereGeometry(body.radius, segs(body), segs(body)),
        new THREE.MeshPhongMaterial({
          map,
          bumpMap: surf.bump,
          bumpScale: BUMP[body.id] || 0.03,
          specularMap: surf.spec,
          specular: new THREE.Color(SPEC_COL[body.id] || 0x666666),
          shininess: SHINE[body.id] || 14,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: map,
          emissiveIntensity: 0.07
        })
      );
    }
    mesh.userData.bodyId = body.id;
    spin.add(mesh);

    let clouds = null;
    if (body.hasClouds) {
      clouds = new THREE.Mesh(
        new THREE.SphereGeometry(body.radius * 1.018, 72, 72),
        new THREE.MeshPhongMaterial({
          map: cloudTex,
          transparent: true,
          depthWrite: false,
          specular: new THREE.Color(0x334455),
          shininess: 8
        })
      );
      spin.add(clouds);
    }

    if (body.hasRings) {
      const tint = body.id === "uranus" ? [190, 220, 216] : [228, 208, 162];
      const rings = new THREE.Mesh(
        new THREE.RingGeometry(body.radius * body.ringInner, body.radius * body.ringOuter, 192, 8),
        new THREE.MeshBasicMaterial({
          map: paintRings(tint, body.id),
          transparent: true,
          side: THREE.DoubleSide,
          depthWrite: false,
          alphaTest: 0.04
        })
      );
      rings.rotation.x = Math.PI / 2;
      tilt.add(rings);
    }

    const hitR = Math.max(body.radius, body.parent ? 0.55 : 0.82);
    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(hitR, 16, 16),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.userData.bodyId = body.id;
    root.add(hit);
    pickables.push(hit);

    let orbitLine = null;
    let orbitHold = null;
    if (body.a > 0) {
      orbitLine = makeOrbitLine(body);
      if (body.parent) {
        orbitHold = new THREE.Group();
        orbitHold.add(orbitLine);
        scene.add(orbitHold);
      } else {
        scene.add(orbitLine);
      }
    }

    scene.add(root);

    const label = document.createElement("button");
    label.type = "button";
    label.className = "label";
    label.dataset.id = body.id;
    label.innerHTML = "<b>" + body.name + "<span class=\"badge\">已暂停</span></b><i>" + body.nameEn + "</i>";
    labelsRoot.appendChild(label);
    label.addEventListener("click", (ev) => {
      ev.stopPropagation();
      focusBody(body.id, true);
    });

    runtime.set(body.id, {
      body,
      root,
      spin,
      mesh,
      clouds,
      orbitLine,
      orbitHold,
      hit,
      label,
      M: wrapAngle(body.M0),
      angleSpin: Math.random() * TWO_PI,
      paused: false,
      world: new THREE.Vector3()
    });
  });

  function worldOf(id) {
    const rt = runtime.get(id);
    return rt ? rt.world : null;
  }

  function placeBodies() {
    CATALOG.forEach((body) => {
      const rt = runtime.get(body.id);
      if (body.kind === "star" || body.a === 0) {
        rt.world.set(0, 0, 0);
      } else if (body.parent) {
        const parent = worldOf(body.parent) || tmp.set(0, 0, 0);
        orbitPoint(body, rt.M, rt.world);
        rt.world.add(parent);
        if (rt.orbitHold) rt.orbitHold.position.copy(parent);
      } else {
        orbitPoint(body, rt.M, rt.world);
      }
      rt.root.position.copy(rt.world);
      rt.spin.rotation.y = rt.angleSpin;
      if (rt.clouds) rt.clouds.rotation.y = rt.angleSpin * 1.15;
    });
    sunLight.position.copy(worldOf("sun") || tmp.set(0, 0, 0));
  }

  function formatDay(day) {
    if (!day) return "—";
    const retro = day < 0 ? " · 逆向 retro" : "";
    return Math.abs(day).toFixed(3) + " 日 d" + retro;
  }

  function setPaused(id, paused) {
    const rt = runtime.get(id);
    if (!rt) return;
    rt.paused = paused;
    rt.label.classList.toggle("is-paused", paused);
    const li = listEl.querySelector('[data-row="' + id + '"]');
    if (li) {
      li.classList.toggle("is-paused", paused);
      const btn = li.querySelector(".pause-one");
      if (btn) btn.innerHTML = paused ? "继续<br>Res" : "暂停<br>Pause";
    }
    if (state.focusId === id) syncCardActions();
    if (rt.orbitLine) rt.orbitLine.material.opacity = paused ? 0.035 : (rt.body.parent ? 0.06 : 0.09);
  }

  function syncCardActions() {
    const rt = runtime.get(state.focusId);
    const btn = document.getElementById("card-pause");
    if (!rt || !btn) return;
    if (rt.paused) {
      btn.classList.add("is-paused");
      btn.innerHTML = "<b>恢复运转</b><i>Resume Body</i>";
    } else {
      btn.classList.remove("is-paused");
      btn.innerHTML = "<b>暂停此天体</b><i>Pause Body</i>";
    }
  }

  function fillCard(id) {
    const body = byId[id];
    if (!body) return;
    card.hidden = false;
    document.getElementById("card-type").textContent = body.type + " / " + body.typeEn;
    document.getElementById("card-title").innerHTML = body.name + " <span>" + body.nameEn + "</span>";
    document.getElementById("card-desc").textContent = body.desc;
    document.getElementById("card-desc-en").textContent = body.descEn;
    const facts = [
      ["类型 Type", body.type + " / " + body.typeEn],
      ["直径 Diameter", body.diameter],
      ["质量 Mass", body.mass],
      ["日距 Distance", body.distance],
      ["公转 Orbital P.", body.period ? body.period.toFixed(3) + " 日 d" : "—"],
      ["自转 Rotation", formatDay(body.day)],
      ["倾角 Incl.", body.tilt.toFixed(2) + "°"],
      ["卫星 Moons", body.moons]
    ];
    document.getElementById("card-facts").innerHTML = facts.map((f) => {
      return "<div><dt>" + f[0] + "</dt><dd>" + f[1] + "</dd></div>";
    }).join("");
    syncCardActions();
  }

  function focusRadius(id) {
    const body = byId[id];
    if (!body || body.kind === "star") return 100;
    const ring = body.hasRings ? body.radius * 2.1 : 0;
    return Math.max(body.radius * 6.8 + ring, 4.8);
  }

  function focusBody(id, fly) {
    const rt = runtime.get(id);
    if (!rt) return;
    state.focusId = id;
    fillCard(id);
    if (fly) state.destRadius = focusRadius(id);
    state.destTarget.copy(rt.world);
    listEl.querySelectorAll("li").forEach((li) => {
      li.classList.toggle("is-focus", li.dataset.row === id);
    });
    const row = listEl.querySelector('[data-row="' + id + '"]');
    if (row && row.scrollIntoView) {
      row.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    }
    runtime.forEach((item) => {
      item.label.classList.toggle("is-focus", item.body.id === id);
    });
    focusStatus.textContent = "已对焦 Focus · " + rt.body.name + " " + rt.body.nameEn;
    if (state.hashReady && location.hash.replace("#", "").toLowerCase() !== id) {
      try { history.replaceState(null, "", "#" + id); } catch (e) { /* ignore */ }
    }
  }

  function applyHash() {
    const id = (location.hash || "").replace("#", "").toLowerCase();
    if (byId[id]) focusBody(id, true);
  }

  function resetView() {
    state.focusId = "sun";
    state.destRadius = 100;
    state.destTarget.set(0, 0, 0);
    state.theta = 0.62;
    state.phi = 1.12;
    focusBody("sun", false);
  }

  function buildList() {
    listEl.innerHTML = CATALOG.map((b) => {
      return (
        '<li data-row="' + b.id + '">' +
          '<button type="button" class="body-pick" data-id="' + b.id + '">' +
            '<span class="row">' +
              '<span class="swatch" style="background:' + b.color + ';color:' + b.color + '"></span>' +
              '<span class="name">' + b.name + "<em>" + b.nameEn + "</em></span>" +
            "</span>" +
            '<span class="sub">' + b.type + " · " + b.distanceAu + "</span>" +
          "</button>" +
          '<button type="button" class="pause-one" data-pause="' + b.id + '">暂停<br>Pause</button>' +
        "</li>"
      );
    }).join("");
  }

  buildList();

  listEl.addEventListener("click", (ev) => {
    const pause = ev.target.closest("[data-pause]");
    if (pause) {
      const id = pause.getAttribute("data-pause");
      const rt = runtime.get(id);
      if (rt) setPaused(id, !rt.paused);
      return;
    }
    const pick = ev.target.closest("[data-id]");
    if (pick) focusBody(pick.getAttribute("data-id"), true);
  });

  function updateSpeedUI() {
    const v = state.speed;
    speedEl.value = String(v);
    speedLabel.textContent = v === 0 ? "静止 Rest" : v + " 日/秒 · d/s";
    document.querySelectorAll("#presets button").forEach((btn) => {
      btn.classList.toggle("on", Number(btn.dataset.speed) === v);
    });
  }

  speedEl.addEventListener("input", () => {
    state.speed = Number(speedEl.value);
    updateSpeedUI();
  });

  document.getElementById("presets").addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-speed]");
    if (!btn) return;
    state.speed = Number(btn.dataset.speed);
    updateSpeedUI();
  });

  function setGlobalPaused(paused) {
    state.globalPaused = paused;
    pauseAllBtn.classList.toggle("is-paused", paused);
    pauseAllBtn.innerHTML = paused
      ? "<b>全部继续</b><i>Resume All</i>"
      : "<b>全部暂停</b><i>Pause All</i>";
  }

  pauseAllBtn.addEventListener("click", () => setGlobalPaused(!state.globalPaused));
  labelsEl.addEventListener("change", () => {
    state.showLabels = labelsEl.checked;
    labelsRoot.style.display = state.showLabels ? "" : "none";
  });
  orbitsEl.addEventListener("change", () => {
    state.showOrbits = orbitsEl.checked;
    runtime.forEach((rt) => {
      if (rt.orbitLine) rt.orbitLine.visible = state.showOrbits;
    });
  });
  document.getElementById("reset-view").addEventListener("click", resetView);
  document.getElementById("card-close").addEventListener("click", () => {
    card.hidden = true;
  });
  document.getElementById("card-pause").addEventListener("click", () => {
    const rt = runtime.get(state.focusId);
    if (rt) setPaused(state.focusId, !rt.paused);
  });
  document.getElementById("card-focus").addEventListener("click", () => {
    focusBody(state.focusId, true);
  });

  const keyFocus = ["sun", "mercury", "venus", "earth", "mars", "jupiter", "saturn", "uranus", "neptune", "pluto"];
  window.addEventListener("keydown", (ev) => {
    if (ev.target && /input|textarea/i.test(ev.target.tagName)) return;
    if (ev.code === "Space") {
      ev.preventDefault();
      setGlobalPaused(!state.globalPaused);
    } else if (ev.key === "Escape") {
      resetView();
    } else if (ev.key === "l" || ev.key === "L") {
      labelsEl.checked = !labelsEl.checked;
      labelsEl.dispatchEvent(new Event("change"));
    } else if (ev.key === "o" || ev.key === "O") {
      orbitsEl.checked = !orbitsEl.checked;
      orbitsEl.dispatchEvent(new Event("change"));
    } else if (ev.key === "r" || ev.key === "R") {
      resetView();
    } else if (ev.key === "m" || ev.key === "M") {
      focusBody("moon", true);
    } else if (ev.key >= "0" && ev.key <= "9") {
      const id = keyFocus[Number(ev.key)];
      if (id) focusBody(id, true);
    }
  });

  function resize() {
    const w = innerWidth;
    const h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);
  resize();

  function ndcFromEvent(ev) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
  }

  function pick(ev) {
    ndcFromEvent(ev);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    return hits.length ? hits[0].object.userData.bodyId : null;
  }

  canvas.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 && ev.pointerType === "mouse") return;
    state.dragging = true;
    state.moved = false;
    state.px = ev.clientX;
    state.py = ev.clientY;
    canvas.setPointerCapture(ev.pointerId);
    canvas.classList.add("is-drag");
  });

  canvas.addEventListener("pointermove", (ev) => {
    if (state.dragging) {
      const dx = ev.clientX - state.px;
      const dy = ev.clientY - state.py;
      if (Math.abs(dx) + Math.abs(dy) > 3) state.moved = true;
      state.px = ev.clientX;
      state.py = ev.clientY;
      state.theta -= dx * 0.005;
      state.phi = Math.max(0.14, Math.min(Math.PI - 0.14, state.phi - dy * 0.005));
      return;
    }
    const id = pick(ev);
    state.hoverId = id;
    canvas.classList.toggle("is-hot", !!id);
  });

  canvas.addEventListener("pointerup", (ev) => {
    if (state.dragging && !state.moved) {
      const id = pick(ev);
      if (id) focusBody(id, true);
    }
    state.dragging = false;
    canvas.classList.remove("is-drag");
  });

  canvas.addEventListener("pointercancel", () => {
    state.dragging = false;
    canvas.classList.remove("is-drag");
  });

  canvas.addEventListener("dblclick", (ev) => {
    if (!pick(ev)) resetView();
  });

  canvas.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const factor = Math.exp(ev.deltaY * 0.00115);
    state.destRadius = THREE.MathUtils.clamp(state.destRadius * factor, 2.4, 280);
  }, { passive: false });

  function advance(dt) {
    if (state.globalPaused) return;
    const step = state.speed * dt;
    clock.simDays += step;
    runtime.forEach((rt) => {
      if (rt.paused) return;
      const body = rt.body;
      if (body.period > 0) rt.M = wrapAngle(rt.M + (TWO_PI / body.period) * step);
      if (body.day) {
        const raw = (TWO_PI / Math.abs(body.day)) * step * Math.sign(body.day);
        const cap = 2.15 * dt;
        rt.angleSpin += THREE.MathUtils.clamp(raw, -cap, cap);
      }
    });
    if (state.speed > 0) {
      belt.rotation.y += 0.00018 * state.speed * dt;
    }
  }

  function updateCamera(dt) {
    const follow = worldOf(state.focusId);
    if (follow) state.destTarget.copy(follow);
    const k = 1 - Math.exp(-4.2 * dt);
    state.target.lerp(state.destTarget, k);
    state.radius += (state.destRadius - state.radius) * k;
    const minR = state.focusId === "sun" ? 14 : Math.max((byId[state.focusId] || {}).radius * 2.1 || 2.4, 2.4);
    state.radius = Math.max(state.radius, minR);
    const sinPhi = Math.sin(state.phi);
    camera.position.set(
      state.target.x + state.radius * sinPhi * Math.sin(state.theta),
      state.target.y + state.radius * Math.cos(state.phi),
      state.target.z + state.radius * sinPhi * Math.cos(state.theta)
    );
    camera.lookAt(state.target);
  }

  function updateLabels() {
    if (!state.showLabels) return;
    const w = innerWidth;
    const h = innerHeight;
    camera.getWorldDirection(camDir);
    const originDist = camera.position.length();
    const shown = [];
    const items = [];
    runtime.forEach((rt) => {
      const el = rt.label;
      tmp.copy(rt.world);
      tmp.y += rt.body.radius * 1.18 + 0.15;
      const to = tmp.clone().sub(camera.position);
      if (to.dot(camDir) < 0) {
        el.style.display = "none";
        return;
      }
      tmp.project(camera);
      const x = (tmp.x * 0.5 + 0.5) * w;
      const y = (-tmp.y * 0.5 + 0.5) * h;
      if (x < -40 || y < -40 || x > w + 40 || y > h + 40) {
        el.style.display = "none";
        return;
      }
      const dist = camera.position.distanceTo(rt.world);
      const focused = rt.body.id === state.focusId;
      const moonFar = rt.body.id === "moon" && state.focusId !== "moon" && state.focusId !== "earth" && dist > 46;
      const tooFar = !focused && dist > 175;
      const innerFar = !focused && originDist > 72 && (rt.body.id === "mercury" || rt.body.id === "moon");
      if (moonFar || tooFar || innerFar) {
        el.style.display = "none";
        return;
      }
      items.push({ el, x, y, dist, focused, id: rt.body.id });
    });
    items.sort((a, b) => (b.focused - a.focused) || (a.dist - b.dist));
    items.forEach((item) => {
      const clash = shown.some((s) => {
        const dx = s.x - item.x;
        const dy = s.y - item.y;
        return dx * dx + dy * dy < 46 * 46;
      });
      if (clash && !item.focused) {
        item.el.style.display = "none";
        return;
      }
      shown.push(item);
      item.el.style.display = "";
      item.el.style.left = item.x + "px";
      item.el.style.top = item.y + "px";
      item.el.style.opacity = item.focused ? "1" : String(THREE.MathUtils.clamp(1.25 - item.dist / 150, 0.28, 0.92));
      item.el.style.zIndex = String(1000 - (item.dist | 0));
    });
  }

  function updateHud() {
    const years = clock.simDays / 365.256;
    timeStatus.textContent =
      "模拟时间 Simulation +" + years.toFixed(2) + " 年 yr · " + clock.simDays.toFixed(1) + " 日 d";
  }

  window.addEventListener("hashchange", applyHash);

  placeBodies();
  resetView();
  state.hashReady = true;
  const params = new URLSearchParams(location.search);
  const qFocus = params.get("focus");
  if (qFocus && byId[qFocus]) focusBody(qFocus, true);
  else applyHash();
  const qPause = params.get("pause");
  if (qPause === "all") setGlobalPaused(true);
  else if (qPause && byId[qPause]) setPaused(qPause, true);
  if (innerWidth <= 760 && state.focusId === "sun") card.hidden = true;
  state.radius = state.destRadius;
  updateCamera(1);
  updateSpeedUI();

  say("进入轨道… / Entering orbit…");
  requestAnimationFrame(() => {
    boot.classList.add("is-gone");
    setTimeout(() => boot.remove(), 600);
  });

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - clock.last) / 1000, 0.05);
    clock.last = now;
    advance(dt);
    placeBodies();
    updateCamera(dt);
    updateLabels();
    updateHud();
    skyStars.rotation.y += dt * 0.0022;
    renderer.render(scene, camera);
  }

  requestAnimationFrame(frame);
})();

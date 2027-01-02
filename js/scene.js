// Scena 3D. Oś X to czas (1 jednostka = jedna świeca, x=0 to teraz), Y to cena, Z to warstwy danych.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { LOOKS, DEFAULT } from './theme.js';
import { BAR, CFG, delta, clamp, volumeProfile } from './detector.js';
import { netR } from './shadow.js';
import { px, big, btc, num, hm, pct } from './format.js';

// Kolory bieżącego wyglądu, podmieniane przez setLook().
export const COL = { ...LOOKS[DEFAULT].scene };
const BARS = 66, H = 27, FLOOR = -19, BOOK_X = 20, BINS = 46, SLICES = 20, FOV = 32;
const Z = { delta: 5, cvd: 9, spot: 13, oi: 17, wall: -7 };
const col = c => new THREE.Color(c);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

export class Scene {
  constructor(host, market, bot, macro) {
    Object.assign(this, { host, m: market, bot, macro });
    const r = this.r = new THREE.WebGLRenderer({ antialias: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 1.75)); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.NoToneMapping;
    this.lr = new CSS2DRenderer(); this.lr.domElement.className = 'labels';
    host.append(r.domElement, this.lr.domElement);
    const s = this.s = new THREE.Scene(); s.background = col(COL.fog); s.fog = new THREE.Fog(COL.fog, 150, 380); this.tinted = [];
    this.cam = new THREE.PerspectiveCamera(FOV, 1, 1, 900);
    this.ctl = new OrbitControls(this.cam, r.domElement); this.ctl.enableDamping = true; this.ctl.maxPolarAngle = Math.PI * 0.56; this.ctl.minDistance = 18; this.ctl.maxDistance = 330;
    this.ctl.addEventListener('start', () => { this.fly = null; if (this.auto) { this.auto = false; this.onview?.(); } });

    s.add(new THREE.HemisphereLight(0xffffff, 0xb9c6d2, 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.9); sun.position.set(-50, 85, 70); sun.target.position.set(-28, -8, 0); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 60, bottom: -60, near: 10, far: 260 }); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.05; sun.shadow.radius = 5;
    s.add(sun, sun.target);

    const floor = this.floor = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshLambertMaterial({ color: COL.floor }));
    floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR; floor.receiveShadow = true; s.add(floor);
    const net = new THREE.GridHelper(720, 120, 0xffffff, 0xffffff); net.position.y = FLOOR + 0.03; Object.assign(net.material, { transparent: true, opacity: 0.16, depthWrite: false }); s.add(net); this.tinted.push([net.material, 'mute']);

    const box = new THREE.BoxGeometry(1, 1, 1);
    const inst = (n, { lit = true, ...opt } = {}, geo = box) => {
      const mesh = new THREE.InstancedMesh(geo, new (lit ? THREE.MeshLambertMaterial : THREE.MeshBasicMaterial)({ color: 0xffffff, ...opt }), n);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.setColorAt(0, col('#fff')); mesh.frustumCulled = false; mesh.count = 0;
      mesh.castShadow = !opt.transparent; mesh.receiveShadow = !opt.transparent; s.add(mesh); return mesh;
    };
    this.bodies = inst(BARS + 2); this.wicks = inst(BARS + 2); this.deltas = inst(BARS + 2); this.cvd = inst(BARS + 2); this.oi = inst(BARS + 2); this.spot = inst(BARS + 2);
    this.prof = inst(60); this.prof.castShadow = false; this.book = inst(BINS * SLICES * 2); this.book.castShadow = false;
    this.ghost = inst(10, { lit: false, transparent: true, opacity: 0.16, depthWrite: false });
    this.shades = inst(6, { transparent: true, opacity: 0.42, depthWrite: false });
    this.parts = inst(2600, { lit: false }, new THREE.SphereGeometry(0.5, 8, 6)); this.parts.receiveShadow = this.parts.castShadow = false;
    this.rings = inst(24, { lit: false, transparent: true, opacity: 0.85, depthWrite: false }, new THREE.TorusGeometry(1, 0.03, 6, 56)); this.beat = inst(130);
    this.bursts = inst(120, {}, new THREE.OctahedronGeometry(0.6)); this.touch = inst(80, {}, new THREE.OctahedronGeometry(0.42));
    this.orbs = inst(12, {}, new THREE.SphereGeometry(0.5, 20, 14)); this.liqs = inst(160); this.liqs.castShadow = false; this.gates = inst(8, { transparent: true, opacity: 0.3, depthWrite: false });
    this.glass = this.zone('range', 0.17); this.risk = this.zone('sell', 0.24); this.gain = this.zone('buy', 0.24); this.cand = this.zone('mute', 0.08); this.edge = this.zone('range', 0.3); this.marks = inst(8, {}, new THREE.OctahedronGeometry(0.9));
    this.coils = inst(480, {}, new THREE.SphereGeometry(0.5, 7, 5));
    this.poc = this.line('range'); this.now = this.line('ink'); this.stop = this.line('sell'); this.target = this.line('buy'); this.entry = this.line('ink');
    this.grid = Array.from({ length: 8 }, () => { const l = this.line('mute'); l.material.transparent = true; l.material.opacity = 0.35; return l; });

    this.labels = new Map(); this.slices = []; this.live = []; this.pops = []; this.waves = []; this.act = 0; this.tmp = new THREE.Object3D(); this.v = new THREE.Vector3(); this.c = new THREE.Color();
    this.lo = this.hi = 0; this.xo = 0; this.auto = true; this.view = 'overview'; this.dim = col(COL.fog);
    this.m.addEventListener('trade', e => this.addTrade(e.detail));
    this.m.addEventListener('big', e => this.wave(e.detail.buy ? 'buy' : 'sell', e.detail.price, 9, 2200));
    this.m.addEventListener('close', () => this.wave('ink', this.m.price, 6, 1600));
    this.m.addEventListener('liq', e => this.pops.push({ ...e.detail, born: performance.now() }));
    this.ray = new THREE.Raycaster(); this.mouse = null;
    r.domElement.addEventListener('pointermove', e => { const b = host.getBoundingClientRect(); this.mouse = { x: e.clientX - b.left, y: e.clientY - b.top, w: b.width, h: b.height }; });
    r.domElement.addEventListener('pointerleave', () => { this.mouse = null; });
    // Poświata: pełny obraz w zakresie HDR, świeci tylko to, co jaśniejsze od zwykłych kolorów.
    this.fx = new EffectComposer(r, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })); this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.55, 0.85);
    this.fx.addPass(new RenderPass(s, this.cam)); this.fx.addPass(this.bloom); this.fx.addPass(new OutputPass()); this.slow = 0;
    this.setLook(DEFAULT); new ResizeObserver(() => this.resize()).observe(host); this.resize();
  }
  setLook(id) {
    const look = LOOKS[id]; Object.assign(COL, look.scene); this.glow = look.bloom; this.bloom.strength = look.bloom; this.bloom.threshold = look.cut ?? 0.85;
    this.s.background.set(COL.fog); this.s.fog.color.set(COL.fog); this.dim.set(COL.fog); this.floor.material.color.set(COL.floor);
    for (const [mat, key] of this.tinted) mat.color.set(COL[key]); this.tick = 0;
  }
  // Fala od ceny: duża transakcja albo zamknięcie świecy.
  wave(key, price, size, ms) { if (document.hidden || reduced) return; this.waves.push({ key, price, size, ms, born: performance.now() }); if (this.waves.length > 24) this.waves.shift(); }
  zone(key, opacity) { const color = COL[key];
    
    const g = new THREE.BoxGeometry(1, 1, 1), m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color, transparent: true }))); m.visible = false; this.tinted.push([m.material, key], [m.children[0].material, key]); this.s.add(m); return m;
  }
  line(key) { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: COL[key] })); m.visible = false; this.tinted.push([m.material, key]); this.s.add(m); return m; }
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.r.setSize(w, h); this.fx.setPixelRatio(Math.min(devicePixelRatio, 1.5)); this.fx.setSize(w, h); this.lr.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    if (!this.fly && this.auto) this.goto(this.view, true);
  }

  y(p) { return (p - (this.lo + this.hi) / 2) / (this.hi - this.lo) * H; }
  x(t) { return (t - this.xo) / BAR; }

  // Kamera
  frame(name) {
    const r = this.bot.range, w = r ? Math.min(BARS, r.n + 8) : 40;
    const V = {
      overview: { at: [-19, -7.5, 0], dir: [0.24, 0.3, 1], w: 109, h: 53 },
      range: { at: [6 - w / 2 + 4, r ? (this.y(r.top) + this.y(r.bottom)) / 2 - 7 : -6, 0], dir: [0.30, 0.30, 1], w: w + 30, h: 47 },
      break: { at: [4, r ? this.y(this.bot.brk?.edge ?? this.m.price) : this.y(this.m.price), 0], dir: [0.42, 0.18, 1], w: 54, h: 31 },
      flow: { at: [15, this.y(this.m.price) * 0.7, -2], dir: [0.95, 0.35, 0.95], w: 44, h: 36 },
      lanes: { at: [-22, FLOOR + 7, 6], dir: [-0.22, 0.42, 1], w: 78, h: 30 },
      liq: { at: [4, -2, 0], dir: [0.24, 0.16, 1], w: 66, h: 42 },
      top: { at: [-18, 0, 2], dir: [0.02, 1, 0.42], w: 104, h: 50 },
    }[name];
    const t = Math.tan(FOV * Math.PI / 360), d = Math.max(V.w / (2 * t * this.cam.aspect), V.h / (2 * t));
    const at = new THREE.Vector3(...V.at); return { at, pos: at.clone().add(new THREE.Vector3(...V.dir).normalize().multiplyScalar(d)) };
  }
  goto(name, instant = false) {
    this.view = name; const f = this.frame(name);
    if (instant || reduced) { this.fly = null; this.ctl.target.copy(f.at); this.cam.position.copy(f.pos); this.ctl.update(); }
    else this.fly = { ...f, t: performance.now(), p0: this.cam.position.clone(), a0: this.ctl.target.clone() };
  }
  direct() { if (this.auto) this.goto({ SCAN: 'overview', RANGE: 'range', BREAK: 'break', POS: 'break', COOL: 'overview' }[this.bot.state]); }

  addTrade({ price, usd, buy }) {
    if (document.hidden) return; this.act = Math.min(1, this.act + usd / this.m.bigUsd);
    this.pile = this.pile || {}; const k = buy ? 'b' : 's', p = this.pile[k] || (this.pile[k] = { usd: 0 }); p.usd += usd; p.price = price; p.buy = buy;
  }
  flushTrades(now) {
    if (now - (this.lf || 0) < 70) return; this.lf = now;
    for (const p of Object.values(this.pile || {})) {
      if (p.usd < this.m.bigUsd / 700) continue; if (p.usd > this.m.bigUsd / 8) this.wave(p.buy ? 'buy' : 'sell', p.price, 3.2, 900);
      this.live.push({ ...p, born: now, dx: Math.random() * 13 - 3, dz: 5 + Math.random() * 10, side: Math.random() * 6 - 3, size: clamp(Math.cbrt(p.usd / this.m.bigUsd) * 1.25, 0.3, 2.6) });
    }
    this.pile = {}; if (this.live.length > 400) this.live.splice(0, this.live.length - 400);
  }

  label(key, text, x, y, z, cls = '') {
    let l = this.labels.get(key);
    if (!l) { const d = document.createElement('div'); l = new CSS2DObject(d); this.s.add(l); this.labels.set(key, l); }
    if (l.txt !== text) { l.element.textContent = text; l.txt = text; }
    const c = `tag ${cls}`; if (l.element.className !== c) { l.element.className = c; l.base = { test: 0, val: 0, range: 0, verdict: 0, liq: 0, price: 1, lane: 1, left: 1, cand: 0 }[cls] ?? (cls.endsWith(' l') ? 0 : 0.5); }
    l.position.set(x, y, z); l.used = this.tick;
    // Podpis, który wyszedłby poza kadr, przesuwa się do środka.
    const W = this.host.clientWidth, w = text.length * 6.9 + 16, sx = (this.v.set(x, y, z).project(this.cam).x + 1) / 2 * W; l.center.set(sx > 0 && sx < W && cls !== 'axis' ? clamp(l.base, 1 - (W - sx - 6) / w, (sx - 6) / w) : l.base, 0.5);
  }
  put(mesh, i, x, y, z, sx, sy, sz, color, ry = 0, glow = 1) {
    const o = this.tmp; o.position.set(x, y, z); o.scale.set(sx, Math.max(sy, 0.001), sz); o.rotation.set(0, ry, 0); o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix); this.c.set(color); if (glow !== 1 && this.glow) this.c.multiplyScalar(glow); mesh.setColorAt(i, this.c);
  }
  fade(mesh, i, f) { mesh.setColorAt(i, this.c.lerp(this.dim, f)); }
  done(mesh, n) { mesh.count = n; mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; }
  bar(l, x0, x1, y, z, t = 0.12) { l.visible = true; l.position.set((x0 + x1) / 2, y, z); l.scale.set(Math.max(0.01, x1 - x0), t, t); }
  area(m, x0, x1, y0, y1, z0, z1) { m.visible = true; m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); m.scale.set(Math.max(0.01, x1 - x0), Math.max(0.01, Math.abs(y1 - y0)), z1 - z0); }

  render(now) {
    const { m, bot } = this, cur = m.current; if (!cur) return;
    this.tick = (this.tick || 0) + 1;
    const vis = m.candles.slice(-BARS), rg = bot.pos?.range || bot.range, pos = bot.pos;
    let lo = Math.min(...vis.map(c => c.l)), hi = Math.max(...vis.map(c => c.h));
    const L = this.m.liqMap;
    if (this.view === 'liq' && L) for (const x of [...L.up, ...L.down]) if (Math.abs(x.price / m.price - 1) < 0.07) { lo = Math.min(lo, x.price * 0.998); hi = Math.max(hi, x.price * 1.002); }
    if (pos) { lo = Math.min(lo, pos.sl0, pos.tp); hi = Math.max(hi, pos.sl0, pos.tp); }
    const pad = (hi - lo) * 0.05; lo -= pad; hi += pad;
    const k = this.hi ? 0.08 : 1; this.lo += (lo - this.lo) * k; this.hi += (hi - this.hi) * k;
    this.xo += (cur.t - this.xo) * (this.xo && cur.t - this.xo < 20 * BAR ? 0.12 : 1);

    this.act *= 0.95; this.drawCandles(vis); this.drawLanes(vis); this.drawBeat(); this.drawCoils(rg); this.drawGrid(vis);
    if (this.tick % 20 === 1) this.wallProfile(vis);
    this.drawRange(rg); this.drawBook(now); this.drawTests(); this.drawRetest(now); this.drawPosition(pos); this.drawShadows(); this.drawLiq(L); this.drawMacro();
    this.flushTrades(now); this.drawParticles(now);
    this.bar(this.now, -0.2, BOOK_X - 0.6, this.y(m.price), 0, 0.1 + 0.12 * this.act);
    this.label('px', px(m.price), BOOK_X - 0.4, this.y(m.price), 0.4, 'price');
    this.finish(now, vis);
  }

  // Koniec klatki, wspólny dla obu botów: sprzątanie podpisów, ruch kamery, poświata.
  finish(now, vis) {
    for (const [key, l] of this.labels) if (l.used !== this.tick) { this.s.remove(l); l.element.remove(); this.labels.delete(key); }
    if (this.fly) {
      const f = this.fly, t = clamp((now - f.t) / 1500), e = t * t * (3 - 2 * t);
      this.cam.position.lerpVectors(f.p0, f.pos, e); this.ctl.target.lerpVectors(f.a0, f.at, e); if (t >= 1) this.fly = null;
    }
    this.ctl.update();
    // W trybie automatycznym kamera lekko krąży, żeby było czuć głębię.
    if (this.auto && !reduced) { const a = 0.09 * Math.sin(now / 9000), d = this.fly ? 0 : a - (this.az ?? a); this.az = a; if (d) this.cam.position.sub(this.ctl.target).applyAxisAngle(this.cam.up, d).add(this.ctl.target); }
    // Zbyt wolny komputer: poświata się wyłącza, reszta zostaje.
    const dt = now - (this.pt || now); this.pt = now; if (this.glow && dt < 150) { this.slow = this.slow * 0.98 + dt * 0.02; if (this.slow > 45 && this.tick > 240) this.glow = 0; }
    this.glow ? this.fx.render() : this.r.render(this.s, this.cam); this.lr.render(this.s, this.cam);
    if (this.tick % 5 === 0) this.hover(vis);
  }

  drawCandles(vis) {
    const mv = Math.max(...vis.map(c => c.v)) || 1, n = vis.length - 1; // grubość świecy to wolumen
    vis.forEach((c, i) => {
      const g = i === n ? 1.25 + 1.6 * this.act : 1, x = this.x(c.t), up = c.c >= c.o, a = this.y(c.o), b = this.y(c.c), color = up ? COL.buy : COL.sell;
      this.put(this.bodies, i, x, (a + b) / 2, 0, 0.74, Math.max(Math.abs(a - b), 0.1), 0.6 + 3.2 * Math.sqrt(c.v / mv), color, 0, g);
      this.put(this.wicks, i, x, (this.y(c.h) + this.y(c.l)) / 2, 0, 0.13, this.y(c.h) - this.y(c.l), 0.13, color, 0, g);
    });
    this.done(this.bodies, vis.length); this.done(this.wicks, vis.length); this.bodies.boundingSphere = null;
  }

  // Trzy pasy na podłodze: delta, CVD i open interest. Każdy ma własną skalę i podpis z wartością.
  drawLanes(vis) {
    const ds = vis.map(delta), md = Math.max(...ds.map(Math.abs)) || 1, mid = FLOOR + 2.6, x0 = this.x(vis[0].t);
    vis.forEach((c, i) => { const h = ds[i] / md * 2.5; this.put(this.deltas, i, this.x(c.t), mid + h / 2, Z.delta, 0.7, Math.max(Math.abs(h), 0.04), 0.8, ds[i] >= 0 ? COL.buy : COL.sell); });
    this.done(this.deltas, vis.length);
    let s = 0; const cv = ds.map(d => s += d); this.curtain(this.cvd, vis, cv, Z.cvd, COL.cvd);
    let q = 0, any = 0; const sp = vis.map(c => { const k = this.m.spot.get(c.t); if (!k) return null; any++; return q += 2 * k.tb - k.v; }); this.curtain(this.spot, vis, sp, Z.spot, COL.spot);
    if (any > 1) { this.label('ls', 'Spot', x0 - 1.5, FLOOR + 1.6, Z.spot, 'lane'); this.label('vs', btc(q), 1.6, FLOOR + 1.6, Z.spot, 'val'); }
    let last = null; const oi = vis.map((c, i) => { const v = i === vis.length - 1 ? this.m.oi : this.m.oiByBar.get(c.t); return last = v ?? last; });
    this.curtain(this.oi, vis, oi, Z.oi, COL.oi);
    const n = vis.length - 1, xl = x0 - 1.5;
    this.label('ld', 'Delta', xl, mid, Z.delta, 'lane'); this.label('lc', 'CVD', xl, FLOOR + 2, Z.cvd, 'lane'); this.label('lo', 'OI', xl, FLOOR + 1, Z.oi, 'lane');
    this.label('vd', btc(ds[n]), 1.6, mid, Z.delta, 'val'); this.label('vc', btc(cv[n]), 1.6, FLOOR + 2, Z.cvd, 'val');
    if (this.m.oi) this.label('vo', `${num(this.m.oi)} BTC`, 1.6, FLOOR + 1, Z.oi, 'val');
  }
  curtain(mesh, vis, v, z, color) {
    const ok = v.filter(x => x != null); if (ok.length < 2) return this.done(mesh, 0);
    const lo = Math.min(...ok), hi = Math.max(...ok); let n = 0;
    v.forEach((x, i) => { if (x == null) return; const h = 0.3 + (x - lo) / (hi - lo || 1) * 3.6; this.put(mesh, n, this.x(vis[i].t), FLOOR + h / 2, z, 0.92, h, 0.5, color); this.fade(mesh, n++, 0.5 * (1 - i / v.length)); });
    this.done(mesh, n);
  }

  // Puls rynku: kupno (w górę) i sprzedaż (w dół) w każdej z ostatnich 60 sekund.
  drawBeat() {
    const N = 60, t = this.m.now(), s0 = Math.floor(t / 1000) * 1000, by = new Map(this.m.secs.slice(-N - 2).map(s => [s.t, s])), mid = FLOOR + 4, w = 17 / N; let n = 0;
    const all = [...by.values()].flatMap(s => [s.buy, s.sell]).sort((a, b) => a - b), mx = all[Math.floor(all.length * 0.92)] || 0; // pojedynczy skok nie spłaszcza reszty
    this.bm = this.bm ? this.bm + (mx - this.bm) * 0.08 : mx;
    for (let i = 0; i < N; i++) {
      const s = by.get(s0 - i * 1000); if (!s) continue; const x = 18.4 - (i + (t - s0) / 1000) * w;
      for (const [v, dir, color] of [[s.buy, 1, COL.buy], [s.sell, -1, COL.sell]]) { const h = 3.6 * Math.sqrt(clamp(v / (this.bm || 1))); if (h < 0.04) continue; this.put(this.beat, n, x, mid + dir * h / 2, 1.5, w * 0.72, h, 0.5, color, 0, i ? 1 : 2); this.fade(this.beat, n++, 0.7 * i / N); }
    }
    this.done(this.beat, n); if (n) this.label('beat', 'Ostatnie 60 s', 15, FLOOR - 0.6, 1.5, 'axis');
  }

  // Dwie sprężyny: od ceny do górnej i do dolnej krawędzi. Im bliżej krawędzi, tym mocniej ściśnięta i jaśniejsza.
  drawCoils(rg) {
    const st = this.bot.state, w = this.bot.weak, k = st === 'RANGE' ? rg : st === 'SCAN' ? w?.range ?? this.bot.nearest : null, p = this.m.price, on = k && p < k.top && p > k.bottom; let n = 0;
    this.cand.visible = false; if (!k) return this.done(this.coils, 0);
    const T = this.y(k.top), B = this.y(k.bottom), P = this.y(p), H2 = T - B, scan = st === 'SCAN';
    if (scan) { const s = clamp((k.score ?? 0) * 100 / 75), a = this.x(k.t0) - 0.5; this.area(this.cand, a, w?.brk ? this.x(k.t1) + 0.5 : 1, B, T, -2.6, 2.6); this.cand.material.opacity = 0.04 + 0.1 * s; this.cand.children[0].material.opacity = 0.35 + 0.5 * s; const pts = Math.round((k.score ?? 0) * 100); this.label('cd', w?.brk ? `Słabszy zakres (${pts}/100) wybity ${w.brk.dir > 0 ? 'górą' : 'dołem'}, sprawdzam na próbę` : w ? `Słabszy zakres: ${pts}/75, śledzę na próbę` : `Kandydat na konsolidację: ${pts}/75`, a, T + 1, 2.6, 'cand'); }
    // Zwoje z kulek: ta sama grubość drutu przy każdym ściśnięciu.
    if (on) for (const [from, len] of [[P, T - P], [B, P - B]]) {
      const g = 1 - len / H2, r = 1 + 0.5 * g, d = 0.3 + 0.12 * g;
      for (let i = 0; i < 240; i++) { const q = i / 239, a = q * Math.PI * 12; this.put(this.coils, n++, 3.2 + Math.cos(a) * r, from + q * len, Math.sin(a) * r, d, d, d, scan ? COL.mute : COL.range, 0, 0.8 + 1.8 * g * g); }
    }
    this.done(this.coils, n);
  }

  drawGrid(vis) {
    const span = this.hi - this.lo, raw = span / 6, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * p).find(k => k >= raw);
    let i = 0; const x0 = this.x(vis[0].t) - 1;
    for (let v = Math.ceil(this.lo / step) * step; v < this.hi && i < 8; v += step, i++) {
      this.bar(this.grid[i], x0, BOOK_X + 11, this.y(v), Z.wall - 0.6, 0.06); this.label(`g${i}`, px(v), x0 - 5, this.y(v), 0, 'axis');
    }
    for (; i < 8; i++) this.grid[i].visible = false;
    const every = 12; for (const c of vis) { const n = Math.round(c.t / BAR); if (n % every === 0) this.label(`t${(n / every) % 16}`, hm(c.t), this.x(c.t), FLOOR, 20, 'axis'); }
  }

  wallProfile(vis) {
    const n = 54, p = volumeProfile(this.m.minutes, vis[0].t, this.m.now(), this.lo, this.hi, n), mx = Math.max(...p.bins) || 1, x0 = this.x(vis[0].t) - 0.5, h = H / n;
    for (let i = 0; i < n; i++) { const w = p.bins[i] / mx * 26 + 0.02; this.put(this.prof, i, x0 + w / 2, -H / 2 + (i + 0.5) * h, Z.wall, w, h * 0.82, 0.5, COL.wall); }
    this.done(this.prof, n);
  }

  drawRange(rg) {
    let n = 0;
    for (const p of this.bot.past.slice(-9)) {
      const a = Math.max(this.x(p.t0) - 0.5, -BARS), b = this.x(p.t1) + 0.5; if (b < -BARS + 1 || (rg && p.t0 === rg.t0)) continue;
      this.put(this.ghost, n++, (a + b) / 2, (this.y(p.top) + this.y(p.bottom)) / 2, 0, b - a, this.y(p.top) - this.y(p.bottom), 3, COL.mute);
      this.label(`h${n}`, `Konsolidacja ${hm(p.t0)}`, a + 5, this.y(p.bottom) - 0.9, 1.5, 'axis');
    }
    this.done(this.ghost, n);
    if (!rg) { this.glass.visible = this.poc.visible = false; this.done(this.touch, 0); return; }
    const active = this.bot.state === 'RANGE', a = this.x(rg.t0) - 0.5, b = active ? 1 : this.x(rg.t1) + 0.5, T = this.y(rg.top), B = this.y(rg.bottom);
    this.area(this.glass, a, b, B, T, -3.2, 3.2);
    this.glass.material.opacity = active && !reduced ? 0.17 + 0.04 * Math.sin(performance.now() / 700) : 0.15;
    this.label('rt', `Góra ${px(rg.top)}`, a, T + 0.9, 3.2, 'range'); this.label('rb', `Dół ${px(rg.bottom)}`, a, B - 0.9, 3.2, 'range');
    if (this.bot.info) { this.bar(this.poc, a, b, this.y(this.bot.info.poc), 3.2, 0.1); if (this.bot.state === 'RANGE' && this.host.clientWidth > 600) this.label('rp', `Najwięcej obrotu ${px(this.bot.info.poc)}`, a - 0.8, this.y(this.bot.info.poc), 3.4, 'left'); }
    let i = 0;
    for (const t of rg.touchTop) this.put(this.touch, i++, this.x(t), T + 0.5, 1.6, 1, 1, 1, COL.range);
    for (const t of rg.touchBottom) this.put(this.touch, i++, this.x(t), B - 0.5, 1.6, 1, 1, 1, COL.range);
    this.done(this.touch, i);
    this.bot.fakes.filter(f => !this.bot.shadows?.some(s => s.bar === f.t)).slice(-3).forEach((f, j) => this.label(`f${j}`, 'Fałszywe wybicie', this.x(f.t), this.y(f.price) + f.dir * 1.6, 1, 'fake'));
  }

  // Arkusz zleceń: przedni rząd to stan na żywo, kolejne rzędy w głąb to przeszłość (co 4 s).
  drawBook(now) {
    if (this.tick % 2) return;
    const snap = this.m.bookReady ? this.m.bookBins(this.lo, this.hi, BINS) : null;
    if (snap) {
      const all = [...snap.bid, ...snap.ask].filter(v => v > 0).sort((a, b) => a - b), mx = all[Math.floor(all.length * 0.96)] || 1;
      this.bmax = this.bmax ? this.bmax + (mx - this.bmax) * 0.05 : mx; const o = this.slices[0], ease = (v, w) => v.map((x, i) => (w[i] ?? x) + (x - (w[i] ?? x)) * 0.3);
      if (o) { snap.bid = ease(snap.bid, o.bid); snap.ask = ease(snap.ask, o.ask); } this.slices[0] = snap;
      if (now - (this.ls || 0) > 4000) { this.ls = now; this.slices.unshift(snap); this.slices.length = Math.min(this.slices.length, SLICES); }
    }
    let n = 0;
    this.slices.forEach((s, j) => {
      const fade = j / SLICES * 0.75;
      for (let i = 0; i < BINS; i++) for (const [v, color] of [[s.bid[i], COL.buy], [s.ask[i], COL.sell]]) {
        if (!v) continue; const y = this.y(s.lo + (i + 0.5) * s.size); if (Math.abs(y) > H / 2 + 0.5) continue;
        const w = clamp(v / this.bmax, 0.02, 1.25) * 9;
        this.put(this.book, n, BOOK_X + w / 2, y, 0.6 - j * 0.8, w, H / BINS * 0.86, 0.7, color, 0, !j && v > this.bmax * 0.95 ? 1.9 : 1);
        this.book.setColorAt(n++, this.c.lerp(this.dim, fade));
      }
    });
    this.done(this.book, n); this.bookSeen = n > 0;
  }

  drawTests() {
    if (this.bookSeen) this.label('bk', this.m.status?.book === 'łączę ponownie' ? 'Arkusz: łączę ponownie' : 'Arkusz zleceń', BOOK_X + 11, H / 2 + 0.6, 1, 'soft');
    const b = this.bot.brk; if (this.bot.state !== 'BREAK' || !b?.result) return this.done(this.orbs, 0);
    const up = b.dir > 0, base = this.y(b.edge), n = b.result.tests.length, step = 1.75;
    b.result.tests.forEach((t, i) => {
      const y = clamp(base, -4, 4) + (n / 2 - i - 0.5) * step, s = t.s == null ? 0.55 : 0.65 + t.s * 0.75;
      this.put(this.orbs, i, 2.6, y, 3.5, s, s, s, t.s == null ? COL.mute : t.s >= 0.6 ? COL.buy : t.s >= 0.3 ? COL.range : COL.sell);
      this.label(`q${i}`, `${t.name}: ${t.value}`, 3.6, y, 3.5, 'test');
    });
    this.done(this.orbs, n);
    this.label('bs', `Wybicie ${up ? 'górą' : 'dołem'}: ${b.result.score.toFixed(0)}/100`, 2.2, clamp(base, -4, 4) + (n / 2 + 0.6) * step, 3.5, 'verdict');
  }

  // Belki likwidacji za strefą „teraz”: długość to wielkość skupiska. Te poza kadrem mają podpis przy krawędzi.
  drawLiq(L) {
    if (!L) return this.done(this.liqs, 0);
    let n = 0; const z = -4.6, len = s => 0.4 + Math.min(1, s / L.max) * 16, quiet = this.bot.state === 'BREAK' && this.view !== 'liq', at = new Map([...L.longs, ...L.shorts].map(x => [x.price, x.size]));
    for (const x of [...L.longs, ...L.shorts]) {
      const y = this.y(x.price); if (Math.abs(y) > H / 2 + 0.3 || n >= 160 || x.size < L.max * 0.02) continue;
      const w = len(x.size); this.put(this.liqs, n, 0.8 + w / 2, y, z, w, Math.max(0.16, L.step / (this.hi - this.lo) * H * 0.8), 1.1, COL.liq);
      this.liqs.setColorAt(n++, this.c.lerp(this.dim, 0.62 * (1 - Math.min(1, x.size / L.max))));
    }
    this.done(this.liqs, n);
    for (const [list, side, name] of [[L.up, 1, 'shortów'], [L.down, -1, 'longów']]) list.forEach((x, i) => {
      if (i && this.view !== 'liq') return; const y = this.y(x.price), what = `Likwidacje ${name} ${px(x.price)}`;
      if (Math.abs(y) <= H / 2 + 0.3) { if (!quiet) this.label(`lq${side}${i}`, what, 1.4 + len(at.get(x.price) || 0), y, z + 0.8, 'liq'); }
      else if (!i) this.label(`lq${side}${i}`, `${side > 0 ? '↑' : '↓'} ${what} (${pct((x.price / this.m.price - 1) * 100)})`, 1.4, side * (H / 2 + 1.3), z, 'liq');
    });
  }

  // Pas przy krawędzi, do której wróciła cena: od miejsca dotknięcia do granicy, za którą to już powrót. W pozycji obejmuje całą strefę.
  drawRetest(now) {
    const v = this.bot.retest, C = { held: COL.buy, wait: COL.range, deep: COL.range, back: COL.sell }, K = { held: 'buy', wait: 'range', deep: 'range', back: 'sell' }; let n = 0; this.edge.visible = false;
    if (v?.atr) {
      const a = this.x(v.t) - 9, out = this.y(v.edge + v.dir * CFG.retestNear * v.atr), deep = this.y(v.edge - v.dir * (v.verdict === 'deep' ? v.width : CFG.returnDeep * v.atr));
      this.area(this.edge, a, 1.4, Math.min(out, deep), Math.max(out, deep), -4.6, 4.6); this.edge.material.color.set(C[v.verdict]); this.edge.children[0].material.color.set(C[v.verdict]);
      this.edge.material.opacity = (v.verdict === 'deep' ? 0.24 : 0.42) + (v.live && !reduced ? 0.16 * Math.sin(now / 260) : 0);
      this.label('rt0', v.verdict === 'deep' ? `Retest całej strefy: ${num(v.pct)}% głębokości` : `${{ held: 'Retest: rynek broni krawędzi', wait: 'Retest nierozstrzygnięty', back: 'Prawdziwy powrót do strefy' }[v.verdict]} ${num(v.hold)}/100`, a, deep - v.dir * 1.3, 4.8, K[v.verdict]);
    }
    for (const r of this.bot.retests ?? []) {
      const x = this.x(r.t); if (r.verdict === 'wait' || x < -BARS || (v && r.t === v.t)) continue;
      this.put(this.marks, n++, x, this.y(r.edge), 2.8, 1, 1.4, 1, C[r.verdict], reduced ? 0 : now / 900, 1.6); if (!v || v.t - r.t > 8 * BAR) this.label(`rm${n}`, { held: 'Retest obroniony', deep: 'Retest całej strefy', back: 'Powrót do strefy' }[r.verdict], x, this.y(r.edge) - r.dir * 2, 3, K[r.verdict]);
    }
    this.done(this.marks, n);
  }

  drawPosition(p) {
    for (const x of [this.risk, this.gain, this.stop, this.target, this.entry]) x.visible = !!p; if (!p) return;
    const a = this.x(p.t), b = Math.max(a + 6, BOOK_X - 1), E = this.y(p.entry), S = this.y(p.sl), T = this.y(p.tp);
    this.area(this.risk, a, b, E, this.y(p.sl0), -2, 2); this.area(this.gain, a, b, E, T, -2, 2);
    this.bar(this.entry, a, b, E, 2, 0.14); this.bar(this.stop, a, b, S, 2, 0.18); this.bar(this.target, a, b, T, 2, 0.18);
    this.label('pe', `${p.dir > 0 ? 'Long' : 'Short'} ${px(p.entry)}`, a + 2.5, E, 2.4, 'soft'); this.label('ps', `${p.be ? 'Stop na zero' : 'Stop'} ${px(p.sl)}`, b - 3, S - p.dir * 0.9, 2.4, 'sell'); this.label('pt', `Cel ${px(p.tp)}`, b - 3, T + p.dir * 0.9, 2.4, 'buy');
    const r = this.bot.pnl(); this.label('pp', `${r.usd >= 0 ? '+' : '−'}${num(Math.abs(r.usd), 2)} USDT`, a + 2.5, this.y(this.m.price) + p.dir * 1.4, 2.4, r.usd >= 0 ? 'buy' : 'sell');
  }

  // Duchy: pole od ceny, po której bot by wszedł, do miejsca, w którym by wyszedł. Szare, dopóki wynik nie zapadł.
  drawShadows() {
    let n = 0; const list = this.bot.shadows ?? [];
    for (const s of list.slice(-12).filter(s => this.x(s.t1 ?? this.m.now()) > -BARS + 4).slice(-4)) {
      const a = this.x(s.t) - 0.5, b = Math.max(a + 1.2, this.x(s.t1 ?? this.m.now()) - 0.5), p = s.exit ?? this.m.price, r = s.r ?? netR(s, p), E = this.y(s.entry), P = this.y(p), fake = s.kind === 'fake';
      this.put(this.shades, n, (a + b) / 2, (E + P) / 2, 1.9, b - a, Math.max(0.3, Math.abs(E - P)), 0.5, s.r == null ? COL.mute : r > 0 ? COL.buy : COL.sell);
      const what = fake ? `Pułapka ${s.dir > 0 ? 'górą' : 'dołem'}` : s.kind === 'weak' ? `Na próbę ${s.dir > 0 ? 'long' : 'short'}` : `Odrzucony ${s.dir > 0 ? 'long' : 'short'}`, val = `${r >= 0 ? '+' : '−'}${num(Math.abs(r), 1)} R`;
      this.label(`sh${n}`, `${what}: ${s.r == null ? `na razie ${val}` : `${fake ? 'dałaby' : 'dałby'} ${val}`}`, (a + b) / 2, clamp(s.dir > 0 ? Math.max(E, P) + 1.3 + (n % 2) * 1.5 : Math.min(E, P) - 1.3 - (n % 2) * 1.5, -H / 2, H / 2 + 2), 2.4, 'ghost'); n++;
    }
    this.done(this.shades, n);
  }

  // Bramy: publikacje makro na osi czasu (tyle, ile mieści wykres, i kilka godzin naprzód).
  drawMacro() {
    let n = 0;
    for (const e of this.macro.events) {
      const x = this.x(e.t); if (x < -BARS || x > BOOK_X - 1 || n >= 8 || !(e.impact === 'High' || e.impact === 'Medium')) continue;
      const w = e.impact === 'High' ? 2 * CFG.macroAfter / BAR : 0.4;
      this.put(this.gates, n, x, FLOOR + 18, 0, w, 36, 9, COL.macro); this.label(`m${n++}`, `${hm(e.t)} ${e.title}`, x, H / 2 + 5, 0, 'macro');
    }
    this.done(this.gates, n);
  }

  drawParticles(now) {
    const life = reduced ? 1 : 1100, y1 = this.y(this.m.price); let n = 0;
    this.live = this.live.filter(p => now - p.born < life + 500);
    for (const p of this.live) {
      const t = clamp((now - p.born) / life), e = t * t, out = 1 - clamp((now - p.born - life) / 500), y = this.y(p.price), from = y + (p.buy ? -11 : 11);
      for (let j = 0; j < (reduced ? 1 : 6) && n < 2600; j++) { // głowa i smuga
        const q = Math.max(0, t - j * 0.035), f = q * q, s = p.size * out * (1 - j * 0.15); if (j && q === 0) break;
        this.put(this.parts, n, p.dx * (1 - f) + 0.2 + p.side * Math.sin(q * Math.PI), from + (y - from) * f, p.dz * (1 - f) + 1, s, s, s, p.buy ? COL.buy : COL.sell, 0, 2.4); if (j) this.fade(this.parts, n, j * 0.15); n++;
      }
    }
    this.done(this.parts, n);
    this.m.big.filter(b => this.m.now() - b.t < 45000).slice(-2).forEach((b, i) => this.label(`b${i}`, `${b.buy ? 'Kupno' : 'Sprzedaż'} ${big(b.usd)}`, -7, y1 + (b.buy ? -5 - i * 1.9 : 5 + i * 1.9), 3, b.buy ? 'buy' : 'sell'));
    n = 0; this.waves = this.waves.filter(w => now - w.born < w.ms);
    for (const w of this.waves) { const t = (now - w.born) / w.ms, e = 1 - (1 - t) ** 3, s = 0.3 + w.size * e; this.put(this.rings, n, 0, this.y(w.price), 0.4, s, s, 1, COL[w.key], 0, 2); this.fade(this.rings, n++, t); }
    this.done(this.rings, n);
    n = 0; this.pops = this.pops.filter(p => now - p.born < 9000);
    this.pops.slice(-10).forEach((p, j) => {
      const t = (now - p.born) / 9000, y = this.y(p.price), f = 1 - (1 - Math.min(1, t * 5)) ** 2, s = (1 - t) * clamp(Math.cbrt(p.usd / 40000), 0.5, 2.2);
      for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; this.put(this.bursts, n++, Math.cos(a) * 2.4 * f, y + Math.sin(a) * 2.4 * f, 2.2, s, s, s, p.long ? COL.sell : COL.buy, now / 400, 2.6); }
      if (p.usd >= 20000 && (j >= this.pops.length - 2 || j >= 8)) this.label(`l${j}`, `Likwidacja ${p.long ? 'longa' : 'shorta'} ${big(p.usd)}`, 0, y + (p.long ? -3.4 : 3.4), 2.4, 'ink');
    });
    this.done(this.bursts, n);
  }

  hover(vis) {
    if (!this.mouse) return this.onhover?.(null);
    const { x, y, w, h } = this.mouse; this.ray.setFromCamera({ x: x / w * 2 - 1, y: 1 - y / h * 2 }, this.cam);
    const hit = [this.bodies, this.wicks, this.deltas].flatMap(b => { b.boundingSphere = null; return this.ray.intersectObject(b); }).sort((a, b) => a.distance - b.distance)[0];
    const c = hit && vis[hit.instanceId]; this.onhover?.(c ? { c, x, y, oi: this.m.oiByBar.get(c.t) } : null);
  }
}

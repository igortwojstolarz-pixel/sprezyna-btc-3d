// Scena 3D bota touch E na silniku ze scene.js. Jedna świeca to godzina, bryły to strefy popytu i podaży, a ich głębokość to absorpcja.
import * as THREE from 'three';
import { Scene, COL } from './scene.js';
import { HOUR, relVolume, nearest, closed, pnl, side } from './touch-data.js';
import { clamp } from './detector.js';
import { px, num } from './format.js';

const BARS = 96, H = 37, MID = 6, FLOOR = -19, END = 19, FOV = 32, VOL = 9;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const day = new Intl.DateTimeFormat('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });

export class TouchScene extends Scene {
  constructor(host, feed) {
    const bot = { state: 'SCAN', range: null, pnl: () => pnl(feed.data.bot.position, feed.price, feed.data.fee) };
    super(host, feed, bot, { events: [] });
    const inst = (n, { lit = true, ...opt } = {}, geo = new THREE.BoxGeometry(1, 1, 1)) => {
      const m = new THREE.InstancedMesh(geo, new (lit ? THREE.MeshLambertMaterial : THREE.MeshBasicMaterial)({ color: 0xffffff, ...opt }), n);
      m.setColorAt(0, new THREE.Color('#fff')); m.frustumCulled = false; m.count = 0; m.castShadow = m.receiveShadow = !opt.transparent; this.s.add(m); return m;
    };
    this.body = inst(BARS + 2); this.wick = inst(BARS + 2); this.vol = inst(BARS + 2);
    this.past = inst(24, { transparent: true, opacity: 0.85 }); this.ends = inst(48, {}, new THREE.OctahedronGeometry(0.75)); this.born = inst(16, {}, new THREE.OctahedronGeometry(1));
    this.beads = inst(80, { lit: false }, new THREE.SphereGeometry(0.5, 8, 6)); this.beads.castShadow = false;
    this.slabs = Array.from({ length: 14 }, () => this.zone('buy', 0.2)); this.limit = this.line('range');
    this.goto('overview', true);
  }
  x(t) { return (t - this.xo) / HOUR; }
  y(p) { return MID + (p - (this.lo + this.hi) / 2) / (this.hi - this.lo) * H; }
  get narrow() { return this.host.clientWidth < 900; } // telefon i małe okno: bliższy kadr i krótsze podpisy
  frame(name) {
    const at = this.hi && this.m.price ? this.y(this.m.price) : 0;
    const whole = this.narrow ? { at: [-3, 1, 0], dir: [0.17, 0.2, 1], w: 58, h: 56 } : { at: [-30, -0.5, 0], dir: [0.17, 0.22, 1], w: 150, h: 55 };
    const V = {
      overview: whole,
      price: { at: [4, clamp(at, -4, 16), 0], dir: [0.42, 0.2, 1], w: 72, h: 38 },
      zones: { at: [-14, 2, 0], dir: [1, 0.3, 0.8], w: 112, h: 56 },
      volume: { at: [-34, FLOOR + 7, 6], dir: [-0.2, 0.36, 1], w: 108, h: 32 },
      top: { at: [-36, 0, 2], dir: [0.02, 1, 0.42], w: 126, h: 52 },
    }[name] ?? whole;
    const t = Math.tan(FOV * Math.PI / 360), d = Math.max(V.w / (2 * t * this.cam.aspect), V.h / (2 * t)), a = new THREE.Vector3(...V.at);
    return { at: a, pos: a.clone().add(new THREE.Vector3(...V.dir).normalize().multiplyScalar(d)) };
  }
  direct() { if (this.auto) this.goto('overview'); }

  render(now) {
    const m = this.m, cur = m.current, price = m.price; if (!cur || !price) return;
    this.tick = (this.tick || 0) + 1;
    const all = m.candles, from = Math.max(0, all.length - BARS), vis = all.slice(from), rv = relVolume(all).slice(from), p = m.data?.bot?.position, near = nearest(m.zones, price);
    let lo = Math.min(price, ...vis.map(c => c.l)), hi = Math.max(price, ...vis.map(c => c.h));
    for (const z of [near.up, near.down]) if (z && Math.abs((z.g ? z.top : z.bot) / price - 1) < 0.05) { lo = Math.min(lo, Math.max(z.bot, price * 0.94)); hi = Math.max(hi, Math.min(z.top, price * 1.06)); }
    if (p) { lo = Math.min(lo, p.stop, p.stop0, p.tp2); hi = Math.max(hi, p.stop, p.stop0, p.tp2); }
    const pad = (hi - lo) * 0.05, k = this.hi ? 0.08 : 1; this.lo += (lo - pad - this.lo) * k; this.hi += (hi + pad - this.hi) * k;
    this.xo += (cur.t - this.xo) * (this.xo && cur.t - this.xo < 20 * HOUR ? 0.12 : 1); this.act *= 0.95; this.used = [price, ...(p ? [p.stop, p.tp2] : [])].map(v => this.y(v));

    this.drawPrice(vis, rv); this.drawVolume(vis, rv); this.drawDays(vis); this.drawZones(m.zones, price, now, near);
    this.drawPosition(p && { dir: p.d, t: Math.max(p.entry_t, this.xo - BARS * HOUR), entry: p.entry, sl: p.stop, sl0: p.stop0, tp: p.tp2 });
    if (p) { this.label('pe', `${side(p.d)} ${px(p.entry)}`, Math.max(-BARS + 9, this.x(p.entry_t) - 0.8), this.y(p.entry), 2.4, 'left'); this.label('ps', `Stop ${px(p.stop)}`, 11, this.y(p.stop), 2.4, 'sell'); this.label('pt', `Cel ${px(p.tp2)}`, 11, this.y(p.tp2), 2.4, 'buy'); const u = this.bot.pnl().usd; this.label('pp', `${u >= 0 ? '+' : '−'}${num(Math.abs(u), 2)} USDT`, 2, this.y(price) + p.d * 1.5, 2.4, u >= 0 ? 'buy' : 'sell'); }
    this.drawPast((m.data?.bot?.trades ?? []).map(closed)); this.drawWay(near, price, now, !p);
    this.flushTrades(now); this.drawParticles(now);
    this.bar(this.now, -0.2, END, this.y(price), 0, 0.1 + 0.12 * this.act); this.label('px', px(price), END, this.y(price), 0.4, 'price');
    this.finish(now, vis);
  }

  drawPrice(vis, rv) {
    const mv = Math.max(...vis.map(c => c.v)) || 1, n = vis.length - 1;
    vis.forEach((c, i) => {
      const x = this.x(c.t), a = this.y(c.o), b = this.y(c.c), color = c.c >= c.o ? COL.buy : COL.sell, g = i === n ? 1.25 + 1.6 * this.act : rv[i] >= 2 ? 1.7 : 1;
      this.put(this.body, i, x, (a + b) / 2, 0, 0.74, Math.max(Math.abs(a - b), 0.1), 0.6 + 3.2 * Math.sqrt(c.v / mv), color, 0, g); this.put(this.wick, i, x, (this.y(c.h) + this.y(c.l)) / 2, 0, 0.14, this.y(c.h) - this.y(c.l), 0.14, color, 0, g);
    });
    this.done(this.body, vis.length); this.done(this.wick, vis.length);
  }

  // Wolumen na podłodze jako krotność średniej. Świeca ponad linią 2× może utworzyć strefę.
  drawVolume(vis, rv) {
    const k = 1.35, h = r => Math.min(r, 5) * k, x0 = this.x(vis[0].t); let n = 0;
    vis.forEach((c, i) => { if (rv[i] == null) return; const y = Math.max(0.05, h(rv[i])), on = rv[i] >= 2; this.put(this.vol, n, this.x(c.t), FLOOR + y / 2, VOL, 0.78, y, 0.9, on ? COL.range : COL.mute, 0, on ? 1.5 : 1); if (!on) this.fade(this.vol, n, 0.25); n++; });
    this.done(this.vol, n); this.bar(this.limit, x0 - 0.5, 1, FLOOR + h(2), VOL, 0.08);
    this.label('v0', 'Wolumen', x0 - 1.5, FLOOR + 0.9, VOL, 'lane'); this.label('v2', '2× średniej', 1.6, FLOOR + h(2), VOL, 'axis');
  }

  drawDays(vis) {
    const span = this.hi - this.lo, raw = span / 6, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * p).find(k => k >= raw), x0 = this.x(vis[0].t) - 1; let i = 0;
    for (let v = Math.ceil(this.lo / step) * step; v < this.hi && i < 8; v += step, i++) { this.bar(this.grid[i], x0, END + 4, this.y(v), -8, 0.06); this.label(`g${i}`, px(v), x0 - 4, this.y(v), 0, 'axis'); }
    for (; i < 8; i++) this.grid[i].visible = false;
    for (const c of vis) { const d = new Date(c.t), h = d.getHours(); if (h === 0 || (h === 12 && !this.narrow)) this.label(`t${c.t}`, h ? '12:00' : day.format(d), this.x(c.t), FLOOR, 14, 'axis'); }
  }

  // Podpisy przy prawej krawędzi rozsuwają się, gdy strefy leżą blisko siebie.
  free(y, dir) { while (this.used.some(u => Math.abs(u - y) < 1.5)) y += dir * 0.4; this.used.push(y); return y; }
  drawZones(zones, price, now, near) {
    const mx = Math.max(1, ...zones.map(z => z.ab)), top = MID + H / 2 + 0.6, low = MID - H / 2 - 0.6; let n = 0, j = 0; 
    for (const s of this.slabs) s.visible = false;
    for (const z of zones) {
      const y0 = this.y(z.bot), y1 = this.y(z.top); if (y1 < low || y0 > top || n >= this.slabs.length) continue;
      const m = this.slabs[n], a = Math.max(-BARS, this.x(z.t)), d = 2.4 + 4.6 * Math.sqrt(z.ab / mx), c = z.g ? COL.buy : COL.sell, on = near.in.includes(z), next = z === near.up || z === near.down;
      this.area(m, a, END, Math.max(low, y0), Math.min(top, y1), -d, d); m.material.color.set(c); m.children[0].material.color.set(c);
      m.material.opacity = (z.hit ? 0.09 : 0.2) + (next ? 0.05 : 0) + (on && !reduced ? 0.12 + 0.1 * Math.sin(now / 260) : 0); m.children[0].material.opacity = z.hit ? 0.35 : 0.9;
      if (this.x(z.t) > -BARS && j < 16) this.put(this.born, j++, this.x(z.t) - (z.tf === 'H4' ? 2.5 : 1), (Math.max(low, y0) + Math.min(top, y1)) / 2, d + 0.6, 1, 1, 1, c, reduced ? 0 : now / 1100, 1.5);
      const edge = clamp(z.g ? y1 : y0, low, top), y = this.free(edge, z.g ? -1 : 1);
      this.label(`z${n++}`, `${z.g ? 'Popyt' : 'Podaż'} ${z.tf}${this.narrow ? '' : ` ${px(z.bot)}–${px(z.top)}`}`, END + 1, y, 0, z.hit ? 'ghost l' : z.g ? 'buy l' : 'sell l');
    }
    this.done(this.born, j);
  }

  // Zakończone transakcje: taśma od wejścia do wyjścia, kolor mówi o wyniku.
  drawPast(list) {
    let n = 0, e = 0;
    for (const t of list.slice(-24)) {
      const b = this.x(t.t1); if (b < -BARS + 1) continue; const a = Math.max(-BARS, this.x(t.t0)), E = this.y(t.entry), X = this.y(t.exit), c = t.usd >= 0 ? COL.buy : COL.sell, w = Math.max(0.5, b - a);
      const o = this.tmp; o.position.set(a + w / 2, (E + X) / 2, 3); o.scale.set(Math.hypot(w, X - E), 0.34, 1.6); o.rotation.set(0, 0, Math.atan2(X - E, w)); o.updateMatrix(); this.past.setMatrixAt(n, o.matrix); this.past.setColorAt(n, this.c.set(c));
      if (this.x(t.t0) >= -BARS) this.put(this.ends, e++, a, E, 3, 0.8, 0.8, 0.8, COL.ink); this.put(this.ends, e++, a + w, X, 3, 1, 1, 1, c, 0, 1.5);
      const up = n % 2 ? 1 : -1; this.label(`p${n++}`, `${side(t.d)} ${t.usd >= 0 ? '+' : '−'}${num(Math.abs(t.usd))} USDT`, a + w / 2, clamp((up > 0 ? Math.max(E, X) : Math.min(E, X)) + up * 1.5, MID - H / 2, MID + H / 2 + 2), 3.2, 'ghost');
    }
    this.done(this.past, n); this.done(this.ends, e);
  }

  // Koraliki płyną od ceny do najbliższej strefy nad i pod nią.
  drawWay(near, price, now, names) {
    let n = 0; const P = this.y(price), x = names ? 5 : 15, z = 4;
    for (const [s, zn] of [[1, near.up], [-1, near.down]]) {
      if (!zn) continue; const edge = zn.g ? zn.top : zn.bot, Y = this.y(edge), len = Math.abs(Y - P); if (Math.abs(Y - MID) > H / 2 + 1 || len < 1) continue;
      const flow = reduced ? 0 : (now / 900) % 1, k = Math.min(36, Math.floor(len / 0.8));
      for (let i = 0; i < k; i++) { const q = (i + flow) / k, d = 0.2 + 0.25 * q; this.put(this.beads, n++, x, P + s * q * len, z, d, d, d, s > 0 ? COL.sell : COL.buy, 0, 0.9 + q); }
      if (names && len > 3) this.label(`w${s}`, `${num(Math.abs(edge / price - 1) * 100, 1)}% do ${s > 0 ? 'podaży' : 'popytu'}`, x + 0.8, P + s * len / 2, z, 'test');
    }
    this.done(this.beads, n);
  }

  hover(vis) {
    if (!this.mouse) return this.onhover?.(null);
    const { x, y, w, h } = this.mouse; this.ray.setFromCamera({ x: x / w * 2 - 1, y: 1 - y / h * 2 }, this.cam);
    const hit = [this.body, this.wick].flatMap(b => { b.boundingSphere = null; return this.ray.intersectObject(b); }).sort((a, b) => a.distance - b.distance)[0], c = hit && vis[hit.instanceId];
    this.onhover?.(c ? { c, x, y } : null);
  }
}

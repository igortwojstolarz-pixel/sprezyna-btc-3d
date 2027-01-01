// Bot 24/7 na serwerze: ten sam silnik co w przeglądarce, tylko bez grafiki.
// Handluje wyłącznie na papierze. Nie zna żadnych kluczy i nie przyjmuje żadnych poleceń z sieci.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Market, LiveFeed, SimFeed, fetchMinutes } from '../js/feed.js';
import { Bot } from '../js/bot.js';
import { Macro } from '../js/macro.js';
import { snapshot } from '../js/remote.js';
import { Phone } from '../js/notify.js';

const env = process.env, root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIR = env.STATE_DIRECTORY || path.join(root, 'state'), PORT = +env.PORT || 8787, BIND = env.BIND || '127.0.0.1', SIM = env.SIM === '1';
const file = n => path.join(DIR, (SIM ? 'sim-' : '') + n), started = Date.now();
const say = t => console.log(t);
fs.mkdirSync(DIR, { recursive: true });

// Zapis przez plik tymczasowy, z poprzednią wersją obok: zanik prądu nie skasuje konta.
function write(name, data) {
  const f = file(name), tmp = `${f}.tmp`, fd = fs.openSync(tmp, 'w');
  fs.writeSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); fs.closeSync(fd);
  if (fs.existsSync(f)) fs.copyFileSync(f, `${f}.bak`);
  fs.renameSync(tmp, f);
}
function read(name, empty) {
  const f = file(name);
  for (const x of [f, `${f}.bak`]) {
    if (!fs.existsSync(x)) continue;
    try { return JSON.parse(fs.readFileSync(x, 'utf8')); } catch (e) { say(`Nie mogę odczytać ${x}: ${e.message}`); }
  }
  if (fs.existsSync(f)) throw new Error(`${f} i jego kopia są uszkodzone. Nie zaczynam od zera, żeby nie nadpisać konta.`);
  return empty;
}

const range = (v, lo, hi) => (Number.isFinite(+v) && v !== '' && v != null ? Math.min(hi, Math.max(lo, +v)) : null);
const store = {
  load() { const s = read('account.json', {}); return { ...s, passScore: range(env.PASS_SCORE, 40, 90) ?? 62, riskPct: range(env.RISK_PCT, 0.1, 2) ?? 0.5 }; },
  save(v) { write('account.json', v); },
};

const market = new Market(), macro = new Macro(), bot = new Bot(market, macro, store);
const feed = SIM ? new SimFeed(market, { barMs: +env.SIM_BAR_MS || 7000 }) : new LiveFeed(market);
// Symulacja nie dzwoni na telefon, chyba że test podał własny adres.
const phone = new Phone({ topic: SIM && !env.NTFY_URL ? '' : env.NTFY_TOPIC, level: env.POWIADOMIENIA || 'wszystko', url: env.NTFY_URL || undefined, say });
bot.away = 'bot był wyłączony';
bot.log = read('log.json', []);
bot.addEventListener('log', e => { say(e.detail.text); logDirty = true; phone.push(e.detail.kind, e.detail.text); });
let logDirty = false;
setInterval(() => { if (logDirty) { logDirty = false; write('log.json', bot.log); } }, 5000);

// Kalendarz makro: serwer buduje go sam, tym samym skryptem co strona.
const macroFile = path.join(DIR, 'macro.json');
macro.source = async () => JSON.parse(fs.readFileSync(macroFile, 'utf8'));
macro.loadLive = async () => {}; // nagłówki RSS czyta przeglądarka
const buildMacro = () => new Promise(ok => execFile('python3', [path.join(root, 'tools', 'macro.py')], { env: { ...env, MACRO_OUT: macroFile }, timeout: 180000 },
  (e, out) => { if (e) say(`Kalendarz makro: ${e.message.split('\n')[0]}`); ok(); }));

let cache = { t: 0, body: '' };
const state = () => { if (Date.now() - cache.t > 500) cache = { t: Date.now(), body: JSON.stringify(snapshot(bot, { started, sim: SIM, phone: phone.on })) }; return cache.body; };
const routes = {
  '/state': state,
  '/trades': () => JSON.stringify(bot.trades.slice(-500)),
  '/shadows': () => JSON.stringify(bot.shadows),
  '/macro.json': () => (fs.existsSync(macroFile) ? fs.readFileSync(macroFile) : null),
};
http.createServer((q, r) => {
  const make = q.method === 'GET' && Object.hasOwn(routes, q.url.split('?')[0]) ? routes[q.url.split('?')[0]] : null;
  let body = null; try { body = make?.(); } catch (e) { say(`HTTP: ${e.message}`); }
  r.writeHead(body ? 200 : 404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' });
  r.end(body ?? '{"error":"brak"}');
}).listen(PORT, BIND, () => say(`Nasłuchuję na ${BIND}:${PORT}${SIM ? ' (symulacja)' : ''}`));

for (let i = 0; ; i++) {
  try { await feed.start(); break; }
  catch (e) { say(`Brak połączenia z Binance: ${e.message}. Próbuję ponownie.`); await new Promise(r => setTimeout(r, Math.min(60000, 3000 * (i + 1)))); }
}
if (!SIM) {
  await buildMacro(); setInterval(buildMacro, 30 * 60000);
  await macro.start(() => {});
  await bot.catchUp(fetchMinutes);
} else { bot.pos = bot.keep = null; bot.shadows = bot.shadows.filter(s => s.r != null).map(s => ({ ...s, done: true })); } // symulacja zaczyna scenariusz od nowa
bot.init(); phone.ready = true;
say(`Powiadomienia na telefon: ${phone.on ? 'włączone' : 'wyłączone'}.`);
market.refreshLiq(); setInterval(() => market.refreshLiq(), 10000);

// Strażnik: gdy dane staną mimo połączenia, proces się kończy, a systemd startuje go od nowa.
if (!SIM) setInterval(() => {
  const quiet = Date.now() + feed.offset - market.lastTradeT;
  if (quiet > 120000) { say(`Brak transakcji od ${Math.round(quiet / 1000)} s, startuję od nowa.`); if (logDirty) write('log.json', bot.log); process.exit(1); }
}, 15000);

for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { bot.save(); write('log.json', bot.log); process.exit(0); });

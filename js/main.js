import { Market, LiveFeed, SimFeed, fetchMinutes } from './feed.js';
import { Bot } from './bot.js';
import { RemoteBot } from './remote.js';
import { Macro } from './macro.js';
import { UI, INFO } from './ui.js';
import { Journal } from './journal.js';
import { LOOKS, paint } from './theme.js';
import { btc, num, hm, px } from './format.js';

const $ = id => document.getElementById(id);
const q = new URLSearchParams(location.search), sim = q.has('symulacja');
const KEY = 'sprezyna-v1', LOOK = 'sprezyna-wyglad';
let look = q.get('wyglad'), view3d = null; try { look ??= localStorage.getItem(LOOK); } catch { /* bez zapisu */ } look = paint(look);
const local = key => ({
  load() { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } },
  save(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* tryb prywatny: konto żyje do zamknięcia karty */ } },
});
const store = sim ? { load: () => ({}), save() {} } : local(KEY);
// Adres bota na serwerze. Pusty oznacza, że bot pracuje w tej karcie.
const server = sim ? '' : await fetch('data/server.json', { cache: 'no-cache' }).then(r => r.json()).then(d => d.url || '').catch(() => '');

const market = new Market(), macro = new Macro(), bot = server ? new RemoteBot(market, server, local('sprezyna-notatki')) : new Bot(market, macro, store);
if (server) { const own = macro.source; macro.source = () => bot.get('/macro.json').catch(own); }
const feed = sim ? new SimFeed(market, { dir: q.get('symulacja') === 'short' ? -1 : 1, barMs: +q.get('tempo') || 7000 }) : new LiveFeed(market);
market.status = feed.status;
const ui = new UI(market, bot, macro, feed);
if (sim) { $('simBanner').hidden = false; $('bSim').hidden = true; }

const journal = new Journal($('journal'), bot, sim);
$('bJournal').onclick = $('bJournal2').onclick = () => { journal.render(); $('dlgJournal').showModal(); };
$('infoBody').innerHTML = INFO(!!server);
if (server) { $('iPass').disabled = $('iRisk').disabled = true; $('bReset').hidden = true; $('setNote').hidden = false; }
$('bInfo').onclick = () => $('dlgInfo').showModal();
$('bSim').onclick = () => { location.search = '?symulacja'; };
$('bSet').onclick = () => { sync(); $('phoneNote').textContent = !server ? 'Działają tylko z botem na serwerze.' : bot.phone ? 'Włączone. Bot wysyła je z serwera do aplikacji ntfy.' : 'Wyłączone na serwerze.'; $('dlgSet').showModal(); };
$('looks').append(...Object.entries(LOOKS).map(([id, t]) => {
  const b = document.createElement('button'), i = document.createElement('i'); b.type = 'button'; b.dataset.id = id; b.setAttribute('aria-pressed', id === look);
  i.append(...['fog', 'buy', 'sell', 'range', 'oi'].map(k => { const c = document.createElement('b'); c.style.background = t.scene[k]; return c; })); b.append(i, t.name);
  b.onclick = () => { look = paint(id); try { localStorage.setItem(LOOK, id); } catch { /* bez zapisu */ } view3d?.setLook(id); for (const x of $('looks').children) x.setAttribute('aria-pressed', x.dataset.id === id); }; return b;
}));
const sync = () => { $('iPass').value = bot.cfg.passScore; $('iRisk').value = bot.cfg.riskPct; $('oPass').textContent = `${bot.cfg.passScore} / 100`; $('oRisk').textContent = `${num(bot.cfg.riskPct, 1)}%`; };
$('iPass').oninput = e => { bot.cfg.passScore = +e.target.value; bot.save(); sync(); };
$('iRisk').oninput = e => { bot.cfg.riskPct = +e.target.value; bot.save(); sync(); };
$('bReset').onclick = () => {
  if (bot.pos) return alert('Najpierw poczekaj na zamknięcie otwartej pozycji.');
  if (confirm('Wyzerować konto do 10 000 USDT i usunąć historię transakcji oraz odrzuconych wybić?')) { bot.equity = 10000; bot.trades = []; bot.shadows = []; bot.save(); ui.render(); }
};

async function boot() {
  for (let i = 0; ; i++) {
    try { await feed.start(); break; }
    catch (e) {
      $('headline').textContent = 'Nie mogę połączyć się z Binance';
      $('story').textContent = `${e.message}. Próbuję ponownie. Jeśli to się powtarza, sieć albo kraj może blokować Binance Futures, a symulacja zadziała mimo to.`;
      $('conn').className = 'conn bad'; $('conn').textContent = 'brak połączenia'; await new Promise(r => setTimeout(r, Math.min(30000, 3000 * (i + 1))));
    }
  }
  if (!sim) macro.start(() => ui.render()); else macro.error = 'W symulacji kalendarz i nagłówki są wyłączone.';
  if (!server && !sim) await bot.catchUp(fetchMinutes);
  if (server) await bot.start(); else bot.init();
  ui.render(); setInterval(() => { ui.render(); if ($('dlgJournal').open) journal.render(); }, 500);
  market.addEventListener('tick', () => { if (document.hidden) document.title = `${px(market.price)} · ${$('headline').textContent}`; });
  await scene();
}

async function scene() {
  let S;
  try { const { Scene } = await import('./scene.js'); S = view3d = new Scene($('stage'), market, bot, macro); S.setLook(look); }
  catch (e) { console.error(e); const d = document.createElement('p'); d.className = 'fail'; d.textContent = 'Ta przeglądarka nie uruchomiła grafiki 3D (WebGL). Bot i opisy działają dalej. Włącz akcelerację sprzętową albo otwórz stronę w Chrome lub Edge.'; $('stage').append(d); return; }
  const V = [['auto', 'Kamera automatyczna'], ['overview', 'Całość'], ['range', 'Konsolidacja'], ['break', 'Cena teraz'], ['flow', 'Arkusz zleceń'], ['liq', 'Likwidacje'], ['lanes', 'Delta i OI'], ['top', 'Z góry']];
  const paint = () => [...$('views').children].forEach(b => b.setAttribute('aria-pressed', b.dataset.v === (S.auto ? 'auto' : S.view)));
  $('views').append(...V.map(([v, t]) => { const b = document.createElement('button'); b.dataset.v = v; b.textContent = t; b.onclick = () => { S.auto = v === 'auto'; S.auto ? S.direct() : S.goto(v); paint(); }; return b; }));
  S.onview = () => { S.view = ''; paint(); }; paint();
  bot.addEventListener('state', () => S.direct());
  const tip = $('tip');
  S.onhover = h => {
    tip.hidden = !h; if (!h) return; const c = h.c;
    tip.textContent = `${hm(c.t)}\nOtwarcie ${px(c.o)}   Zamknięcie ${px(c.c)}\nMaks. ${px(c.h)}   Min. ${px(c.l)}\nWolumen ${num(c.v)} BTC   Delta ${btc(2 * c.tb - c.v)}${h.oi ? `\nOpen interest ${num(h.oi)} BTC` : ''}`;
    tip.style.left = `${Math.min(h.x + 16, $('stage').clientWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${Math.max(8, h.y - tip.offsetHeight - 12)}px`;
  };
  if (q.has('debug')) Object.assign(window, { S, bot, market, macro, feed });
  let first = true;
  const loop = t => { try { S.render(t); if (first) { first = false; S.goto('overview', true); S.direct(); } } catch (e) { console.error(e); } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
boot();

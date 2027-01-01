// Zakładka Touch E: panele i opisy obok sceny 3D.
import { TouchFeed, HOUR, story, event, closed, nearest, pnl, side, age, relVolume } from './touch-data.js';
import { paint } from './theme.js';
import { num, px, usd, pct, hm, dur, esc, plural } from './format.js';

const $ = id => document.getElementById(id), q = new URLSearchParams(location.search);
let look = q.get('wyglad'); try { look ??= localStorage.getItem('sprezyna-wyglad'); } catch { /* bez zapisu */ } look = paint(look);
const text = (id, t) => { const e = $(id); if (e.textContent !== t) e.textContent = t; };
const html = (id, h) => { const e = $(id); if (e.src_ !== h) { e.innerHTML = h; e.src_ = h; } };
const facts = (id, list) => html(id, list.filter(Boolean).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join(''));
const dm = t => `${new Date(t).toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' })} ${hm(t)}`;

const url = await fetch('data/server.json', { cache: 'no-cache' }).then(r => r.json()).then(d => d.url || '').catch(() => '');
const feed = new TouchFeed(url);

function render() {
  const d = feed.data, price = feed.price, c = feed.candles;
  if (price) text('price', px(price));
  if (c.length > 24 && price) text('chg', `${pct((price / c[c.length - 25].c - 1) * 100, 2)} w 24 h`);
  const bad = [!feed.liveOk && 'cena na żywo', (feed.offline || feed.late) && 'bot'].filter(Boolean);
  $('conn').className = `conn ${bad.length ? 'bad' : 'ok'}`; text('conn', bad.length ? `brak: ${bad.join(', ')}` : 'na żywo');
  if (!d) { text('headline', 'Łączę się z botem touch E'); text('story', feed.tried ? 'Serwer na razie nie odpowiada. Próbuję ponownie.' : 'Pobieram strefy, konto i świece z Bitget.'); return; }
  const b = d.bot, p = b.position, zones = feed.zones, near = nearest(zones, price), list = (b.trades ?? []).map(closed);
  $('copyBanner').hidden = !d.copy;
  const [h, s] = feed.offline ? ['Touch E nie odpowiada', `Ostatni kontakt ${age(feed.got)} temu. Cena jest na żywo, ale strefy i konto pochodzą sprzed przerwy.`]
    : feed.late ? ['Touch E nie dostaje nowych danych', `${d.error ?? 'Brak świeżych danych'}. Ostatni udany krok bota ${d.seen ? `${age(d.seen)} temu` : 'był przed uruchomieniem'}. Konto i strefy mogą być nieaktualne.`] : story(d, zones, price);
  text('headline', h); text('story', s);
  html('steps', ['Czekam na dotknięcie', 'Pozycja otwarta'].map((t, i) => `<li${+!!p === i ? ' aria-current="step"' : ''}><span>${t}</span></li>`).join(''));
  text('equity', `${num(b.equity, 2)} USDT`); text('equityNote', d.copy ? 'wirtualne konto, kopia z GitHuba' : 'wirtualne konto, bot na serwerze');

  $('secPos').hidden = !p;
  if (p) {
    const r = pnl(p, price, d.fee), e = $('posPnl'); text('posPnl', usd(r.usd)); e.className = r.usd >= 0 ? 'pos' : 'neg';
    facts('posFacts', [['Kierunek', `${side(p.d)}, dźwignia ${num(p.lev)}x`], ['Wejście', `${px(p.entry)} (${dm(p.entry_t)})`], ['Stop', `${px(p.stop)} (${pct((p.stop / price - 1) * 100, 2)})`], ['Cel', `${px(p.tp2)} (${pct((p.tp2 / price - 1) * 100, 2)})`],
      ['Depozyt', `${num(p.margin, 2)} USDT`], ['Strata na stopie', `${usd(-p.risk_usdt - d.fee * p.margin * p.lev)}`], ['Wynik w R przed kosztami', `${r.r >= 0 ? '+' : '−'}${num(Math.abs(r.r), 2)} R`], ['Trwa', `${dur(Date.now() - p.entry_t)}, limit ${dur(240 * HOUR)}`]]);
  }

  const row = z => `<li><b class="${z.g ? 'pos' : 'neg'}">${z.g ? 'Popyt' : 'Podaż'} ${esc(z.tf)}</b><span>${px(z.bot)}–${px(z.top)}</span><em>${price >= z.bot && price <= z.top ? 'cena w strefie' : pct(((z.g ? z.top : z.bot) / price - 1) * 100)}</em><small>absorpcja ${num(z.ab)} BTC, ${age(z.t)} temu${z.hit == null ? '' : z.hit ? ', już dotknięta' : ', jeszcze nietknięta'}</small><i style="width:${Math.round(100 * z.ab / Math.max(...zones.map(x => x.ab)))}%"></i></li>`;
  const mid = z => (z.bot + z.top) / 2, sorted = [...zones].sort((a, k) => mid(k) - mid(a)), cut = sorted.findIndex(z => mid(z) < price), at = cut < 0 ? sorted.length : cut;
  html('zoneList', `${sorted.slice(0, at).map(row).join('')}<li class="here">Cena teraz ${px(price)}</li>${sorted.slice(at).map(row).join('')}`);
  text('zoneNote', zones.length ? `${plural(zones.length, 'ważna strefa', 'ważne strefy', 'ważnych stref')} w zasięgu 12% od ceny. Pasek pokazuje, ile BTC wchłonął rynek w tym miejscu.` : 'W zasięgu 12% od ceny nie ma teraz ważnej strefy.');

  const rv = relVolume(c), now2 = rv[rv.length - 1], hot = rv.slice(-24).filter(x => x >= 2).length;
  facts('volFacts', [['Bieżąca godzina', now2 == null ? 'brak danych' : `${num(now2, 1)}× średniej`], ['Świece od 2× w ostatniej dobie', String(hot)], ['Do policzenia', d.pending == null ? 'sprawdzam' : String(d.pending)]]);

  const win = list.filter(t => t.usd > 0).length, sum = b.equity - b.account_start;
  text('accSum', usd(sum)); $('accSum').className = sum >= 0 ? 'pos' : 'neg';
  facts('accFacts', [['Start', `${num(b.account_start)} USDT`], ['Zmiana', pct((b.equity / b.account_start - 1) * 100)], ['Zakończone transakcje', `${b.n_trades}, na plus ${win}`]]);
  html('curve', curve([...(b.equity_curve ?? [])]));

  html('log', d.events.slice(0, 60).map(event).map(e => `<li class="${e.kind}"><time>${dm(e.t)}</time><span>${esc(e.text)}</span></li>`).join('') || '<li><span></span><span>Jeszcze nic.</span></li>');
  html('trades', list.length ? `<tr><th>Otwarcie</th><th>Kierunek</th><th>Ceny</th><th>Wyjście</th><th class="r">Wynik</th></tr>${[...list].reverse().map(t => `<tr><td>${dm(t.t0)}</td><td>${side(t.d)}</td><td>${px(t.entry)} → ${px(t.exit)}</td><td>${esc(t.why)}</td><td class="r ${t.usd >= 0 ? 'pos' : 'neg'}">${usd(t.usd)}</td></tr>`).join('')}` : '<tr><td>Jeszcze żadnej.</td></tr>');
  if (document.hidden && price) document.title = `${px(price)} · ${h}`; else document.title = 'Touch E: bot BTC na strefach w 3D';
}

// Konto po każdej transakcji. Pozioma linia to stan początkowy.
function curve(pts) {
  if (pts.length < 2) return ''; const W = 350, H = 90, v = pts.map(x => x[1]), lo = Math.min(...v), hi = Math.max(...v), X = i => 4 + i / (v.length - 1) * (W - 8), Y = a => H - 6 - (a - lo) / (hi - lo || 1) * (H - 12), n = v.length - 1;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Konto od ${num(v[0], 2)} do ${num(v[n], 2)} USDT"><line class="base" x1="0" x2="${W}" y1="${Y(v[0])}" y2="${Y(v[0])}"/><polyline points="${v.map((a, i) => `${X(i).toFixed(1)},${Y(a).toFixed(1)}`).join(' ')}"/>${pts.map((a, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(a[1]).toFixed(1)}" r="3.5"><title>${esc(`${dm(a[0])}: ${num(a[1], 2)} USDT`)}</title></circle>`).join('')}</svg>`;
}

async function scene() {
  let S;
  try { const { TouchScene } = await import('./touch3d.js'); S = new TouchScene($('stage'), feed); S.setLook(look); }
  catch (e) { console.error(e); const p = document.createElement('p'); p.className = 'fail'; p.textContent = 'Ta przeglądarka nie uruchomiła grafiki 3D (WebGL). Opisy i konto działają dalej.'; $('stage').append(p); return; }
  const V = [['auto', 'Kamera automatyczna'], ['overview', 'Całość'], ['price', 'Cena teraz'], ['zones', 'Strefy z boku'], ['volume', 'Wolumen'], ['top', 'Z góry']];
  const mark = () => [...$('views').children].forEach(b => b.setAttribute('aria-pressed', b.dataset.v === (S.auto ? 'auto' : S.view)));
  $('views').append(...V.map(([v, t]) => { const b = document.createElement('button'); b.dataset.v = v; b.textContent = t; b.onclick = () => { S.auto = v === 'auto'; S.auto ? S.direct() : S.goto(v); mark(); }; return b; }));
  S.onview = () => { S.view = ''; mark(); }; mark();
  const tip = $('tip');
  S.onhover = h => {
    tip.hidden = !h; if (!h) return; const c = h.c, r = relVolume(feed.candles)[feed.candles.indexOf(c)];
    tip.textContent = `${dm(c.t)}\nOtwarcie ${px(c.o)}   Zamknięcie ${px(c.c)}\nMaks. ${px(c.h)}   Min. ${px(c.l)}\nWolumen ${num(c.v)} BTC${r ? `, ${num(r, 1)}× średniej` : ''}`;
    tip.style.left = `${Math.min(h.x + 16, $('stage').clientWidth - tip.offsetWidth - 8)}px`; tip.style.top = `${Math.max(8, h.y - tip.offsetHeight - 12)}px`;
  };
  if (q.has('debug')) Object.assign(window, { S, feed, render });
  const loop = t => { try { S.render(t); } catch (e) { console.error(e); } requestAnimationFrame(loop); }; requestAnimationFrame(loop);
}

$('bInfo').onclick = () => $('dlgInfo').showModal();
render(); setInterval(render, 500);
await feed.start(); feed.tried = true; render(); await scene();

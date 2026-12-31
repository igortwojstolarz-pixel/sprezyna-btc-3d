// Powiadomienia na telefon przez ntfy. Tylko wysyła, niczego nie odbiera.
// Nazwa kanału działa jak hasło: nie trafia do stanu bota, dziennika ani na stronę.
const TRADES = ['enter', 'win', 'loss', 'stop'];
// Ważność w ntfy: 4 głośno, 3 zwykle, 2 po cichu.
const KINDS = {
  enter: [4, t => t.startsWith('LONG') ? 'Long otwarty' : 'Short otwarty', t => t.startsWith('LONG') ? 'chart_with_upwards_trend' : 'chart_with_downwards_trend'],
  win: [4, () => 'Pozycja zamknięta na plus', () => 'white_check_mark'], loss: [4, () => 'Pozycja zamknięta na minus', () => 'x'], stop: [3, () => 'Stop na zero'],
  break: [3, () => 'Wybicie, sprawdzam'], retest: [3, () => 'Retest'], range: [2, () => 'Nowa konsolidacja'], fake: [2, () => 'Fałszywe wybicie'], reject: [2, () => 'Wybicie odrzucone'],
};
const RANGE_GAP = 3600000, OLD = 15 * 60000;

export function compose(kind, text, level = 'wszystko') {
  const k = Object.hasOwn(KINDS, kind) && level !== 'nie' && (level !== 'transakcje' || TRADES.includes(kind)) ? KINDS[kind] : null;
  return k && { title: k[1](text), message: text, priority: k[0], tags: k[2] ? [k[2](text)] : [] };
}

export class Phone {
  constructor({ topic, level, url = 'https://ntfy.sh', say = () => {}, post = (...a) => fetch(...a), wait = ms => new Promise(r => setTimeout(r, ms)), now = Date.now }) {
    this.on = /^[-\w]{8,64}$/.test(topic ?? '') && level !== 'nie';
    Object.assign(this, { topic, level, url: `${url.replace(/\/$/, '')}/`, say, post, wait, now, queue: [], ready: false, rangeAt: -Infinity });
  }
  // Przed pełnym startem przechodzą tylko pozycje rozliczone po przerwie. Reszta to powtórki po restarcie.
  push(kind, text) {
    const m = this.on && (this.ready || kind === 'win' || kind === 'loss') ? compose(kind, text, this.level) : null; if (!m) return;
    if (kind === 'range') { if (this.now() - this.rangeAt < RANGE_GAP) return; this.rangeAt = this.now(); }
    this.queue.push({ ...m, at: this.now() }); if (this.queue.length > 30) this.queue.shift();
    return this.flush();
  }
  async flush() {
    if (this.busy) return; this.busy = true;
    for (let tries = 0; this.queue.length;) {
      const head = this.queue[0], { at, ...m } = head, drop = () => { if (this.queue[0] === head) this.queue.shift(); tries = 0; }; let code = 0;
      if (this.now() - at > OLD) { drop(); this.say('Powiadomienie na telefon przepadło: ntfy nie odpowiadało przez 15 minut.'); continue; }
      try { code = (await this.post(this.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: this.topic, ...m }), signal: AbortSignal.timeout(10000) })).status; } catch { /* brak sieci, ponowi */ }
      if (code >= 200 && code < 300) drop();
      else if (code >= 400 && code < 500 && code !== 429 && code !== 408) { drop(); this.say(`Powiadomienie na telefon odrzucone, kod ${code}.`); }
      else await this.wait(Math.min(120000, 5000 * 2 ** tries++));
    }
    this.busy = false;
  }
}

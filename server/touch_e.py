"""Bot touch E na serwerze. Zasady i konto liczy niezmieniony kod z repozytorium bot-tradingowy (katalog TOUCH_CODE).
Ten plik uruchamia go w pętli, pilnuje konta i udostępnia stan do odczytu pod /touch. Tylko papier: bez kluczy, zleceń i poleceń z sieci."""
import http.server, json, math, os, shutil, sys, threading, time

CODE = os.environ.get('TOUCH_CODE', '/opt/sprezyna/touch'); OUT = os.environ.get('STATE_DIRECTORY', 'state-touch')
SEED = os.environ.get('TOUCH_SEED', '/opt/sprezyna/touch-konto'); PORT = int(os.environ.get('TOUCH_PORT', 8788)); PAUSE = int(os.environ.get('TOUCH_PAUSE', 30))
NAME = 'btc_touch_e'; HOUR = 3600000; BARS = 72
SHOW = ('wejście', 'zamknięta', 'przegapione', 'pominięte_miejsce', 'pominięte_zamknięcie', 'błąd', 'm1_błąd', 'rozgrzewka', 'reset_konta')
BOT = os.path.join(OUT, NAME); STATE = os.path.join(BOT, 'state.json'); BAK = STATE + '.bak'


def say(t): print(t, flush=True)


def good(path):
    try:
        with open(path, encoding='utf-8') as f: return isinstance(json.load(f).get('equity'), (int, float))
    except (OSError, ValueError, AttributeError): return False


def prepare():
    """Konto musi już istnieć: na serwerze albo w kopii przeniesionej z GitHuba. Bot nigdy nie zaczyna po cichu od zera."""
    if good(STATE): return
    if good(BAK): shutil.copyfile(BAK, STATE); return say('Konto odtworzone z kopii, bo główny plik był uszkodzony.')
    if os.path.exists(STATE): sys.exit(f'{STATE} i jego kopia są uszkodzone. Nie zaczynam od zera, żeby nie stracić konta.')
    if not good(os.path.join(SEED, NAME, 'state.json')): sys.exit('Brak konta touch E do przeniesienia. Nie zaczynam od zera.')
    for d in ('_shared', NAME):
        os.makedirs(os.path.join(OUT, d), exist_ok=True)
        for f in os.listdir(os.path.join(SEED, d)):
            if f not in ('state.json', 'lock', 'overrides.json'): shutil.copyfile(os.path.join(SEED, d, f), os.path.join(OUT, d, f))
    shutil.copyfile(os.path.join(SEED, NAME, 'state.json'), STATE + '.tmp'); os.replace(STATE + '.tmp', STATE)  # na końcu, żeby przerwane przenoszenie zaczęło się od nowa
    say('Konto touch E przeniesione z GitHuba.')


def backup():
    if not good(STATE): return
    with open(STATE, 'rb') as a, open(BAK + '.tmp', 'wb') as b: b.write(a.read()); b.flush(); os.fsync(b.fileno())
    os.replace(BAK + '.tmp', BAK)


def events(n=60):
    out = []
    try:
        with open(os.path.join(BOT, 'events.jsonl'), encoding='utf-8') as f: lines = f.read().splitlines()[-4000:]
    except OSError: return out
    for line in reversed(lines):
        try: e = json.loads(line)
        except ValueError: continue
        if e.get('type') not in SHOW or (out and e['type'] in ('błąd', 'm1_błąd') and out[-1]['type'] == e['type']): continue
        e.pop('bot', None); e.pop('gdzie', None); out.append(e)
        if len(out) >= n: break
    return out


def touched(zones, m15):
    """Dopisuje do strefy, czy cena już w niej była. Nowe wejście daje tylko pierwsze dotknięcie."""
    return [z + [any((b[3] <= z[2]) if z[0] == 'G' else (b[2] >= z[1]) for b in m15 if b[0] >= z[4])] for z in zones]


def clean(x):
    """NaN i nieskończoność psują JSON w przeglądarce, więc zamienia je na brak wartości."""
    if isinstance(x, dict): return {k: clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)): return [clean(v) for v in x]
    if isinstance(x, (str, bool, int)) or x is None: return x
    return float(x) if math.isfinite(x) else None


def panel(P, hub, cfg, now, started, error):
    m15 = hub.m15; price = m15[-1][4] if m15 else None
    b = P.bot_panel(OUT, cfg, price, now)
    for k in ('events', 'lessons', 'lessons_auto', 'advice', 'causes', 'tp1_r', 'tp2_r', 'after', 'enabled'): b.pop(k, None)
    z = P.active_zones(OUT, price, now, cfg['thr'], cfg['group'], cfg['zone_life_days'], tuple(cfg['tfset']), max_n=14)
    return dict(v=1, now=now, started=started, seen=hub.last_refresh, error=error, price=price, pending=hub.pending, last_m15=m15[-1][0] if m15 else None, fee=cfg['fee_rt'], buf=cfg['buf'],
                zones=touched(z, m15), candles=[r[:6] for r in hub.h1[-BARS:]], bot=b, events=events())


class Web(http.server.BaseHTTPRequestHandler):
    body = b''
    def do_GET(self):
        ok = self.path.split('?')[0] == '/touch' and Web.body
        data = Web.body if ok else b'{"error":"brak"}'
        self.send_response(200 if ok else 404)
        for k, v in (('content-type', 'application/json; charset=utf-8'), ('cache-control', 'no-store'), ('access-control-allow-origin', '*'), ('x-content-type-options', 'nosniff'), ('content-length', str(len(data)))): self.send_header(k, v)
        self.end_headers(); self.wfile.write(data)
    def log_message(self, *a): pass


def main():
    sys.path.insert(0, CODE); prepare()
    from nlbot.exchanges import get_exchange, RateLimiter
    from swingbot.runner import Bot, Hub, load_config
    from swingbot import panel_data as P
    cfg = load_config(os.path.join(CODE, 'swingbot', 'configs', NAME + '.json')); ex = get_exchange('bitget'); ex.lim = RateLimiter(8)
    hub = Hub(ex, os.path.join(OUT, '_shared'), cfg['zone_life_days'], cfg['use_hft']); bot = Bot(cfg, OUT, hub)
    started = int(time.time() * 1000)
    def publish(error=None): Web.body = json.dumps(clean(panel(P, hub, cfg, int(time.time() * 1000), started, error)), ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
    if hub.h1 and hub.m15: publish()  # pierwszy krok może trwać kilka minut, więc konto widać od razu
    threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Web).serve_forever, daemon=True).start()
    say(f'Touch E działa, /touch na porcie {PORT}.')
    while True:
        t = time.time() * 1000; bot.step(); backup()
        late = t - (hub.last_refresh or started) > 180000  # krok się nie udał, a ostatni udany był dawno
        publish('Bitget nie odpowiada' if late else None)
        time.sleep(120 if late else PAUSE)


if __name__ == '__main__': main()

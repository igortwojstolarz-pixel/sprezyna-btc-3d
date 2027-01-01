#!/usr/bin/env bash
# Instaluje bota na Ubuntu lub Debianie. Ponowne uruchomienie aktualizuje kod i zostawia konto bez zmian.
# Opcje (zmienne): ADDR=adres.domeny  SIM=1 (symulacja)  SRC=/katalog (kod z dysku zamiast z GitHuba)
set -euo pipefail
REPO=igortwojstolarz-pixel/sprezyna-btc-3d
APP=/opt/sprezyna
SIM=${SIM:-0}
SRC=${SRC:-}
ADDR=${ADDR:-}
CADDY=/etc/caddy/Caddyfile
# Drugi bot, touch E: jego kod (dokładnie ta wersja) i konto są w osobnym repozytorium.
TOUCH_REPO=igortwojstolarz-pixel/bot-tradingowy
TOUCH_SHA=6c410d6b77974148392049bac0bd64743b0d1e98

step() { printf '\n== %s\n' "$*"; }
die() { printf '\nBŁĄD: %s\n' "$*" >&2; exit 1; }

main() {
  [ "$(id -u)" = 0 ] || die "Uruchom przez sudo."
  command -v apt-get >/dev/null || die "Potrzebny jest Ubuntu albo Debian."
  command -v systemctl >/dev/null || die "Ten serwer nie ma systemd."
  case "$(uname -m)" in x86_64) ARCH=x64 ;; aarch64) ARCH=arm64 ;; *) die "Nieobsługiwany procesor $(uname -m)." ;; esac

  export DEBIAN_FRONTEND=noninteractive
  step "Pakiety systemowe"
  if command -v cloud-init >/dev/null; then timeout 300 cloud-init status --wait >/dev/null 2>&1 || true; fi
  apt-get -o DPkg::Lock::Timeout=300 update -qq
  apt-get -o DPkg::Lock::Timeout=300 install -y -qq curl ca-certificates xz-utils python3 >/dev/null

  if [ "$SIM" != 1 ]; then
    step "Czy Binance odpowiada z tego serwera"
    code=$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://fapi.binance.com/fapi/v1/time || true)
    [ "$code" = 200 ] || die "Binance odpowiedział kodem $code (451 lub 403 oznacza blokadę tej lokalizacji). Nic nie zainstalowałem poza pakietami. Zmień lokalizację serwera."
    echo "Tak."
  fi

  step "Node.js"
  mkdir -p "$APP"
  tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
  base=https://nodejs.org/dist/latest-v24.x
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/sums"
  name=$(grep -o "node-v[0-9.]*-linux-$ARCH.tar.xz" "$tmp/sums" | head -n1)
  [ -n "$name" ] || die "Nie znalazłem Node.js dla $ARCH."
  if [ "$(cat "$APP/node/.name" 2>/dev/null || true)" != "$name" ]; then
    curl -fsSL "$base/$name" -o "$tmp/$name"
    (cd "$tmp" && grep " $name\$" sums | sha256sum -c --quiet -) || die "Suma kontrolna Node.js się nie zgadza."
    mkdir "$tmp/node" && tar -xJf "$tmp/$name" -C "$tmp/node" --strip-components=1
    echo "$name" > "$tmp/node/.name"
    rm -rf "$APP/node"; mv "$tmp/node" "$APP/node"
  fi
  "$APP/node/bin/node" --version

  step "Kod bota"
  mkdir "$tmp/app"
  if [ -n "$SRC" ]; then cp -r "$SRC/js" "$SRC/server" "$SRC/tools" "$SRC/package.json" "$tmp/app/"
  else curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/main" | tar -xz -C "$tmp/app" --strip-components=1; fi
  [ -f "$tmp/app/server/server.js" ] || die "Pobrany kod jest niekompletny."
  chown -R root:root "$tmp/app" "$APP/node"; chmod -R u=rwX,go=rX "$tmp/app" "$APP/node"; chmod 755 "$APP"
  rm -rf "$APP/app.old"; [ ! -d "$APP/app" ] || mv "$APP/app" "$APP/app.old"
  mv "$tmp/app" "$APP/app"

  [ -f /etc/sprezyna.env ] || cat > /etc/sprezyna.env <<'EOF'
# Ustawienia bota. Po zmianie: sudo systemctl restart sprezyna
# Wymagana ocena wybicia, od 40 do 90
PASS_SCORE=62
# Ryzyko na transakcję w procentach wirtualnego konta, od 0.1 do 2
RISK_PCT=0.5
EOF
  # Kanał powiadomień: losowa nazwa powstaje raz, na tym serwerze, i zostaje przy aktualizacjach.
  if ! grep -q '^NTFY_TOPIC=' /etc/sprezyna.env; then
    cat >> /etc/sprezyna.env <<EOF
# Powiadomienia na telefon: wszystko, transakcje albo nie
POWIADOMIENIA=wszystko
# Kanał w aplikacji ntfy. Działa jak hasło, nie pokazuj go nikomu.
NTFY_TOPIC=sprezyna-$(head -c 600 /dev/urandom | LC_ALL=C tr -dc 'a-hjkmnp-z2-9' | cut -c1-14)
EOF
  fi
  if [ -n "${NTFY_URL:-}" ] && ! grep -q '^NTFY_URL=' /etc/sprezyna.env; then echo "NTFY_URL=$NTFY_URL" >> /etc/sprezyna.env; fi
  chmod 600 /etc/sprezyna.env
  install -m 755 "$APP/app/server/telefon.sh" /usr/local/bin/sprezyna-telefon

  step "Usługa"
  cat > /etc/systemd/system/sprezyna.service <<EOF
[Unit]
Description=Sprezyna, bot BTC na papierze
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
ExecStart=$APP/node/bin/node --max-old-space-size=300 $APP/app/server/server.js
EnvironmentFile=/etc/sprezyna.env
Environment=SIM=$SIM SIM_BAR_MS=${SIM_BAR_MS:-7000} SITE=https://${REPO%%/*}.github.io/${REPO##*/}/
Restart=always
RestartSec=10
DynamicUser=yes
StateDirectory=sprezyna
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
CapabilityBoundingSet=
MemoryMax=700M

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable -q sprezyna
  systemctl restart sprezyna
  wait_for http://127.0.0.1:8787/state || { journalctl -u sprezyna -n 30 --no-pager; die "Bot nie wystartował."; }
  echo "Działa."

  step "Bot touch E"
  if touch_bot; then echo "Działa."; else echo "UWAGA: touch E nie wystartował. Sprężyna działa dalej. Powód jest w liniach powyżej."; fi

  step "Adres HTTPS"
  [ -n "$ADDR" ] || ADDR=$(pick_addr)
  [ -n "$ADDR" ] || die "Bot działa, ale nie znam publicznego adresu serwera. Uruchom ponownie z ADDR=1-2-3-4.sslip.io, wpisując adres IP z panelu z myślnikami."
  echo "$ADDR"
  apt-get -o DPkg::Lock::Timeout=300 install -y -qq caddy >/dev/null
  if [ -f /etc/caddy/Caddyfile ] && ! grep -q '^# sprezyna' /etc/caddy/Caddyfile; then cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.przed-sprezyna; fi
  cat > /etc/caddy/Caddyfile <<EOF
# sprezyna
$ADDR {
	encode gzip
	handle /touch {
		reverse_proxy 127.0.0.1:8788
	}
	handle {
		reverse_proxy 127.0.0.1:8787
	}
}
EOF
  if command -v ufw >/dev/null && ufw status | grep -q '^Status: active'; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi
  systemctl enable -q caddy
  start_caddy || { journalctl -u caddy -n 25 --no-pager; die "Bot działa, ale serwer HTTPS (Caddy) nie wystartował. Powód jest w liniach powyżej."; }
  if wait_for "https://$ADDR/state" ${CURL_OPTS:-}; then
    printf '\nGOTOWE. Adres bota: https://%s\nPodaj ten adres, żeby podłączyć stronę.\n' "$ADDR"
    sprezyna-telefon || true
  else
    journalctl -u caddy -n 15 --no-pager
    die "Bot działa, ale adres https://$ADDR nie odpowiada. Sprawdź, czy porty 80 i 443 są otwarte."
  fi
}

# Osobna usługa, więc awaria jednego bota nie zatrzymuje drugiego. Konto przenosi się z GitHuba tylko raz, potem żyje na serwerze.
touch_bot() {
  local t
  [ "$(curl -s -o /dev/null -m 15 -w '%{http_code}' https://api.bitget.com/api/v2/public/time || true)" = 200 ] || { echo "Bitget nie odpowiada z tego serwera."; return 1; }
  apt-get -o DPkg::Lock::Timeout=300 install -y -qq python3-numpy >/dev/null || return 1
  t=$(mktemp -d "$APP/touch.XXXXXX") || return 1
  curl -fsSL "https://codeload.github.com/$TOUCH_REPO/tar.gz/$TOUCH_SHA" | tar -xz -C "$t" --strip-components=3 --wildcards '*/docs/narzedzia/swingbot/*' '*/docs/narzedzia/nlbot/*' || { rm -rf "$t"; return 1; }
  [ -f "$t/swingbot/runner.py" ] || { echo "Pobrany kod touch E jest niekompletny."; rm -rf "$t"; return 1; }
  chown -R root:root "$t"; chmod -R u=rwX,go=rX "$t"; rm -rf "$APP/touch"; mv "$t" "$APP/touch"
  rm -rf "$APP/touch-konto"
  if [ ! -e /var/lib/private/sprezyna-touch/btc_touch_e/state.json ]; then
    mkdir "$APP/touch-konto"
    curl -fsSL "https://codeload.github.com/$TOUCH_REPO/tar.gz/refs/heads/swingbot-data" | tar -xz -C "$APP/touch-konto" --strip-components=1 --wildcards '*/_shared/*' '*/btc_touch_e/*' || { echo "Nie pobrałem konta touch E."; return 1; }
    chmod -R u=rwX,go=rX "$APP/touch-konto"
  fi
  cat > /etc/systemd/system/sprezyna-touch.service <<EOF
[Unit]
Description=Touch E, bot BTC na papierze
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
ExecStart=/usr/bin/python3 -B $APP/app/server/touch_e.py
Environment=PYTHONUNBUFFERED=1 PYTHONUTF8=1 TOUCH_CODE=$APP/touch TOUCH_SEED=$APP/touch-konto
Restart=always
RestartSec=15
DynamicUser=yes
StateDirectory=sprezyna-touch
StateDirectoryMode=0700
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
CapabilityBoundingSet=
MemoryMax=500M

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload && systemctl enable -q sprezyna-touch && systemctl restart sprezyna-touch || return 1
  wait_for http://127.0.0.1:8788/touch || { journalctl -u sprezyna-touch -n 30 --no-pager; return 1; }
}

# Adresy z sieci wewnętrznej, niewidoczne z internetu (kropki lub myślniki).
private() { [[ "$1" =~ ^(10|127|192[.-]168|169[.-]254|172[.-](1[6-9]|2[0-9]|3[01])|100[.-](6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))[.-] ]]; }
# Aktualizacja zachowuje dotychczasowy adres. Nowa instalacja bierze publiczny adres IP i darmową nazwę, która na niego wskazuje.
pick_addr() {
  local old ip url
  old=$(grep -A1 '^# sprezyna' "$CADDY" 2>/dev/null | sed -n '2s/ {.*//p' || true)
  if [ -n "$old" ] && ! private "$old"; then echo "$old"; return 0; fi
  ip=$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)
  if [ -z "$ip" ] || private "$ip"; then
    ip=
    for url in https://checkip.amazonaws.com https://api.ipify.org; do
      ip=$(curl -4 -fsS -m 10 "$url" 2>/dev/null | tr -d '[:space:]' || true)
      if [[ "$ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] && ! private "$ip"; then break; fi
      ip=
    done
  fi
  [ -z "$ip" ] || echo "${ip//./-}.sslip.io"
}

# Zaraz po instalacji Caddy czasem nie wstaje za pierwszym razem, więc próbuje kilka razy i pokazuje powód.
start_caddy() {
  local i
  for i in 1 2 3 4 5; do
    if systemctl restart caddy 2>/dev/null; then return 0; fi
    echo "Caddy nie wystartował (próba $i): $(journalctl -u caddy -n 40 --no-pager -o cat | grep -iE 'error|failed|in use' | tail -n 2 | cut -c1-300 || true)"
    sleep 4; systemctl reset-failed caddy || true
  done
  return 1
}

wait_for() { for _ in $(seq 45); do curl -fsS -m 5 -o /dev/null "$@" 2>/dev/null && return 0; sleep 2; done; return 1; }

main

#!/usr/bin/env bash
# Pokazuje nazwę kanału powiadomień i wysyła na telefon wiadomość próbną.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Uruchom przez sudo: sudo sprezyna-telefon"; exit 1; }
. /etc/sprezyna.env
[ -n "${NTFY_TOPIC:-}" ] || { echo "Brak nazwy kanału w /etc/sprezyna.env."; exit 1; }
cat <<EOF

POWIADOMIENIA NA TELEFON
1. Zainstaluj aplikację ntfy (Google Play albo App Store). Konto nie jest potrzebne.
2. Dodaj w niej kanał o nazwie:

   $NTFY_TOPIC

3. Sprawdź, czy działa: sudo sprezyna-telefon

Nazwa kanału działa jak hasło. Nie wysyłaj jej nikomu i zasłoń ją na zrzutach ekranu.

EOF
if [ "${POWIADOMIENIA:-wszystko}" = nie ]; then echo "Powiadomienia są teraz wyłączone w /etc/sprezyna.env."; exit 0; fi
if curl -fsS -m 15 -o /dev/null -H 'Content-Type: application/json' -d "{\"topic\":\"$NTFY_TOPIC\",\"title\":\"Sprężyna\",\"message\":\"Powiadomienia działają.\"}" "${NTFY_URL:-https://ntfy.sh}/"; then
  echo "Próbne powiadomienie wysłane."
else
  echo "Nie udało się wysłać próbnego powiadomienia. Bot działa dalej."
fi

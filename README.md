# Sprężyna: bot BTC 15 min w 3D

Wykrywa konsolidacje na BTCUSDT (Binance Futures, świece 15 min), sprawdza wybicia i otwiera krótkie longi lub shorty **na wirtualnym koncie**. Wszystko, co widzi, pokazuje w scenie 3D i opisuje po polsku. Nie łączy się z żadnym kontem giełdowym i nie wysyła zleceń.

- `index.html`: dane na żywo
- `index.html?symulacja`: wymyślony scenariusz ze wszystkimi etapami (`?symulacja=short` w drugą stronę)
- `touch.html`: drugi bot, touch E, w osobnej zakładce
- `tests.html`: testy silnika w przeglądarce

## Budowa

| Plik | Rola |
|---|---|
| `js/detector.js` | wskaźniki, konsolidacja, testy wybicia, plan pozycji, interwał świec w `MIN`, wszystkie progi w `CFG` |
| `js/bot.js` | etapy pracy, konto na papierze, pamięć zakresu po nieudanym wybiciu, śledzenie słabszych zakresów |
| `js/shadow.js` | śledzenie wybić, w które bot nie wszedł, i statystyki odmów |
| `js/feed.js` | Binance: świece, transakcje, arkusz, likwidacje, open interest, rynek spot; symulacja |
| `js/macro.js`, `tools/macro.py` | kalendarz publikacji i nagłówki |
| `js/liq.js`, `tools/liq.py` | mapa likwidacji: model BingX, zapasowo szacunek z open interest |
| `server/`, `js/remote.js` | bot 24/7 na serwerze i jego podgląd na stronie |
| `js/notify.js`, `server/telefon.sh` | powiadomienia na telefon przez ntfy |
| `js/journal.js` | journal transakcji, statystyki, eksport CSV |
| `js/scene.js`, `js/ui.js` | widok 3D, opisy i panele |
| `touch.html`, `js/touch.js`, `js/touch-data.js`, `js/touch3d.js` | zakładka touch E: panele, dane i scena 3D |
| `server/touch_e.py` | usługa touch E na serwerze |
| `js/theme.js` | wersje wyglądu: Noc, Żar, Dzień |

GitHub Actions (`.github/workflows/pages.yml`) publikuje stronę i co 10 minut lub rzadziej odświeża dane o likwidacjach, a co około 30 minut kalendarz makro. GitHub wyłącza harmonogram po 60 dniach bez zmian w repozytorium, wtedy trzeba go włączyć ponownie w zakładce Actions.

## Bot 24/7 na serwerze

Wystarczy najmniejszy VPS z Ubuntu 24.04, publicznym adresem IPv4 i otwartymi portami 22, 80 i 443, w kraju, z którego Binance Futures odpowiada. Na serwerze:

```
curl -fsSL https://raw.githubusercontent.com/igortwojstolarz-pixel/sprezyna-btc-3d/main/server/install.sh | sudo bash
```

Skrypt najpierw sprawdza, czy Binance odpowiada, potem instaluje Node.js, usługę `sprezyna` i Caddy z certyfikatem HTTPS, a na końcu wypisuje adres. Ten adres wpisuje się w `data/server.json` i od tej chwili strona pokazuje bota z serwera. To samo polecenie aktualizuje kod i nie rusza konta.

- Powiadomienia na telefon: `sudo sprezyna-telefon` pokazuje nazwę kanału w aplikacji [ntfy](https://ntfy.sh) i wysyła wiadomość próbną. Zakres ustawia `POWIADOMIENIA` w `/etc/sprezyna.env`: `wszystko`, `transakcje` albo `nie`
- Podgląd pracy: `journalctl -u sprezyna -f`
- Ustawienia: `/etc/sprezyna.env`, potem `sudo systemctl restart sprezyna`
- Konto i journal: `/var/lib/sprezyna/account.json`

### Touch E

Ten sam skrypt instaluje drugą usługę, `sprezyna-touch`. Zasady i konto liczy niezmieniony kod z repozytorium [bot-tradingowy](https://github.com/igortwojstolarz-pixel/bot-tradingowy) w wersji wpisanej w `TOUCH_SHA` w `server/install.sh`. Zmiana zasad tam nie działa na serwerze, dopóki nie zmieni się ten numer.

Przy pierwszej instalacji konto, otwarta pozycja i historia przechodzą z gałęzi `swingbot-data`. Później żyją tylko na serwerze, a aktualizacja ich nie rusza. Bez konta do przeniesienia bot nie startuje, żeby nie zacząć po cichu od zera. Awaria jednej usługi nie zatrzymuje drugiej.

- Podgląd pracy: `journalctl -u sprezyna-touch -f`
- Konto: `/var/lib/sprezyna-touch/btc_touch_e/` (`state.json`, `trades.csv`, `events.jsonl`)

Serwer tylko udostępnia stan do odczytu. Nie ma żadnych kluczy, nie przyjmuje poleceń z sieci i handluje wyłącznie na papierze.

## Likwidacje z BingX

BingX wymaga klucza API. Wystarczy klucz **tylko do odczytu**, bez handlu i wypłat. W repozytorium: Settings, Secrets and variables, Actions, dwa sekrety: `BINGX_KEY` i `BINGX_SECRET`. Nigdy nie wpisuj ich do plików, bo repozytorium jest publiczne. Bez klucza strona pokazuje własny szacunek i mówi o tym w panelu.

## Ograniczenia

- Stop leży za drugą krawędzią konsolidacji, a cel zwykle bliżej, więc zysk bywa mniejszy od ryzyka. Bot musi mieć rację częściej niż w połowie przypadków, żeby zarabiać. Wpisy z czasów stopu w strefie mają w journalu dopisek i nie wchodzą do statystyk odrzuconych wybić.
- Strategia nie była sprawdzana na historii. Progi pochodzą z opisanych metod, a próg konsolidacji ustawiono na danych losowych: przy 75 punktach około 15% czysto losowych wykresów nadal wygląda jak konsolidacja. Słabsze zakresy (od 55 punktów) bot śledzi na próbę, bez wchodzenia, żeby pokazać, czy ten próg kosztuje zyski.
- Bez serwera bot działa, dopóki karta jest otwarta.
- Wynik liczy prowizję 0,05% na stronę, ale nie poślizg.

Uruchomienie lokalne: `python -m http.server 8765` i http://localhost:8765

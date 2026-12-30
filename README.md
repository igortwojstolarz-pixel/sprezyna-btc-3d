# Sprężyna: bot BTC 5 min w 3D

Wykrywa konsolidacje na BTCUSDT (Binance Futures, świece 5 min), sprawdza wybicia i otwiera krótkie longi lub shorty **na wirtualnym koncie**. Wszystko, co widzi, pokazuje w scenie 3D i opisuje po polsku. Nie łączy się z żadnym kontem giełdowym i nie wysyła zleceń.

- `index.html`: dane na żywo
- `index.html?symulacja`: wymyślony scenariusz ze wszystkimi etapami (`?symulacja=short` w drugą stronę)
- `tests.html`: testy silnika w przeglądarce

## Budowa

| Plik | Rola |
|---|---|
| `js/detector.js` | wskaźniki, konsolidacja, testy wybicia, plan pozycji, wszystkie progi w `CFG` |
| `js/bot.js` | etapy pracy, konto na papierze |
| `js/feed.js` | Binance: świece, transakcje, arkusz, likwidacje, open interest; symulacja |
| `js/macro.js`, `tools/macro.py` | kalendarz publikacji i nagłówki |
| `js/liq.js`, `tools/liq.py` | mapa likwidacji: model BingX, zapasowo szacunek z open interest |
| `js/journal.js` | journal transakcji, statystyki, eksport CSV |
| `js/scene.js`, `js/ui.js` | widok 3D, opisy i panele |

GitHub Actions (`.github/workflows/pages.yml`) publikuje stronę i co 10 minut lub rzadziej odświeża dane o likwidacjach, a co około 30 minut kalendarz makro. GitHub wyłącza harmonogram po 60 dniach bez zmian w repozytorium, wtedy trzeba go włączyć ponownie w zakładce Actions.

## Likwidacje z BingX

BingX wymaga klucza API. Wystarczy klucz **tylko do odczytu**, bez handlu i wypłat. W repozytorium: Settings, Secrets and variables, Actions, dwa sekrety: `BINGX_KEY` i `BINGX_SECRET`. Nigdy nie wpisuj ich do plików, bo repozytorium jest publiczne. Bez klucza strona pokazuje własny szacunek i mówi o tym w panelu.

## Ograniczenia

- Strategia nie była sprawdzana na historii. Progi pochodzą z opisanych metod, a próg konsolidacji ustawiono na danych losowych: przy 75 punktach około 15% czysto losowych wykresów nadal wygląda jak konsolidacja.
- Bot działa, dopóki karta jest otwarta.
- Wynik liczy prowizję 0,05% na stronę, ale nie poślizg.

Uruchomienie lokalne: `python -m http.server 8765` i http://localhost:8765

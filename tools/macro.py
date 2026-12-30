"""Buduje data/macro.json: kalendarz publikacji z USA i nagłówki krypto (źródła, których przeglądarka nie może czytać sama)."""
import json
import os
import pathlib
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

OUT = pathlib.Path(os.environ.get("MACRO_OUT") or pathlib.Path(__file__).resolve().parent.parent / "data" / "macro.json")
CALENDAR = "https://nfs.faireconomy.media/ff_calendar_thisweek.json"
FEEDS = {
    "Cointelegraph": "https://cointelegraph.com/rss",
    "The Block": "https://www.theblock.co/rss.xml",
    "Decrypt": "https://decrypt.co/feed",
    "CNBC": "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114",
    "CNBC Economy": "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=20910258",
    "Rezerwa Federalna": "https://www.federalreserve.gov/feeds/press_all.xml",
}


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (macro-snapshot)"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read()


def main():
    old = json.loads(OUT.read_text("utf-8")) if OUT.exists() else {"events": [], "news": [], "updated": None}
    try:  # ostatnio opublikowana wersja jest nowsza niż ta z repozytorium
        live = json.loads(get(os.environ["SITE"] + "data/macro.json"))
        if live["updated"] > (old["updated"] or ""):
            old = live
        if (datetime.now(timezone.utc) - datetime.fromisoformat(live["updated"])).total_seconds() < 25 * 60:
            OUT.write_text(json.dumps(live, ensure_ascii=False, indent=1), "utf-8")
            return print("kalendarz jest świeży, nie pobieram ponownie")
    except Exception as e:
        print("brak opublikowanej wersji:", type(e).__name__)
    try:
        events = [{k: e.get(k, "") for k in ("title", "date", "impact", "forecast", "previous")}
                  for e in json.loads(get(CALENDAR)) if e.get("country") == "USD"]
        updated = datetime.now(timezone.utc).isoformat()
    except Exception as e:  # stary kalendarz zostaje ze starą datą, a strona pokaże, że jest nieaktualny
        print("kalendarz:", e)
        events, updated = old["events"], old["updated"]

    news = []
    for source, url in FEEDS.items():
        try:
            for i in list(ET.fromstring(get(url).strip()).iter("item"))[:15]:
                news.append({"source": source, "title": (i.findtext("title") or "").strip(), "link": (i.findtext("link") or "").strip(),
                             "date": parsedate_to_datetime(i.findtext("pubDate")).astimezone(timezone.utc).isoformat()})
        except Exception as e:
            print(source, e)
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps({"updated": updated, "events": events, "news": news or old["news"]}, ensure_ascii=False, indent=1), "utf-8")
    print(len(events), "publikacji,", len(news), "nagłówków")


if __name__ == "__main__":
    main()

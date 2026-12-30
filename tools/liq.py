"""Pobiera rozkład likwidacji BTC z BingX do data/liq.json.

Klucz (tylko odczyt) przychodzi ze zmiennych BINGX_KEY i BINGX_SECRET, czyli z sekretów repozytorium.
Do pliku trafiają wyłącznie poziomy. Klucz ani podpis nigdy nie są wypisywane.
"""
import hashlib
import hmac
import json
import os
import pathlib
import time
import urllib.request

OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "liq.json"
URL = "https://open-api.bingx.com/openApi/swap/v1/liquidation/levels"


def fetch(key, secret):
    query = f"symbol=BTC-USDT&timestamp={int(time.time() * 1000)}"
    sign = hmac.new(secret.encode(), query.encode(), hashlib.sha256).hexdigest()
    req = urllib.request.Request(f"{URL}?{query}&signature={sign}", headers={"X-BX-APIKEY": key, "User-Agent": "liquidation-snapshot"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())


def parse(res):
    d = res["data"]
    points = [[float(p["price"]), float(p["currentIntensity"])] for p in d["points"] if float(p["currentIntensity"] or 0) > 0]
    return {"status": "ok", "updated": int(d["updateTime"]), "price": float(d["currentPrice"]), "points": points}


def main():
    key, secret = os.environ.get("BINGX_KEY", "").strip(), os.environ.get("BINGX_SECRET", "").strip()
    try:
        res = fetch(key or "brak", secret or "brak")
        if res.get("code") == 0:
            out = parse(res)
            print("BingX:", len(out["points"]), "poziomów")
        else:
            out = {"status": "error" if key else "no_key", "code": res.get("code")}
            print("BingX odpowiedział kodem", res.get("code"), "" if key else "(brak klucza w sekretach)")
    except Exception as e:
        out = {"status": "error" if key else "no_key", "code": getattr(e, "code", None)}
        print("BingX niedostępny:", type(e).__name__, out["code"])
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out), "utf-8")


if __name__ == "__main__":
    main()

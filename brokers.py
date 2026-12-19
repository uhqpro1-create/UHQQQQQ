"""Brokers : SimBroker (compte fictif interne, prix réels Kraken, sans clé) et
AlpacaBroker (compte « paper trading » gratuit d'Alpaca, argent fictif)."""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import requests

log = logging.getLogger("broker")


class BrokerError(Exception):
    pass


@dataclass
class Bar:
    t: float  # début de la bougie (timestamp Unix, secondes)
    o: float
    h: float
    l: float
    c: float
    v: float = 0.0


class Broker:
    name = "base"

    def bars(self, symbol, limit):  # bougies, la dernière peut être en cours
        raise NotImplementedError

    def account(self, prices):  # {"equity", "cash"}
        raise NotImplementedError

    def positions(self):  # {symbole: {"qty", "avg_price"}}
        raise NotImplementedError

    def buy(self, symbol, notional, price):  # {"qty", "price", "fee"}
        raise NotImplementedError

    def sell(self, symbol, qty, price):  # {"qty", "price", "fee", "proceeds"}
        raise NotImplementedError

    def dump(self):
        return None

    def load(self, data):
        pass


# ----------------------------------------------------------------------------
# Données de marché : Kraken (public, sans clé, pas bloqué depuis l'Europe)
# ----------------------------------------------------------------------------
class KrakenData:
    URL = "https://api.kraken.com/0/public/OHLC"

    def __init__(self, timeframe_min=15, session=None):
        self.tf = timeframe_min
        self.http = session or requests.Session()

    @staticmethod
    def pair(symbol):
        base, quote = symbol.split("/")
        return ("XBT" if base == "BTC" else base) + quote

    def bars(self, symbol, limit):
        r = self.http.get(self.URL, params={"pair": self.pair(symbol), "interval": self.tf}, timeout=15)
        if r.status_code != 200:
            raise BrokerError(f"Kraken HTTP {r.status_code}")
        data = r.json()
        if data.get("error"):
            raise BrokerError(f"Kraken : {data['error']}")
        result = data["result"]
        key = next(k for k in result if k != "last")
        rows = [Bar(float(x[0]), float(x[1]), float(x[2]), float(x[3]), float(x[4]), float(x[6]))
                for x in result[key]]
        return rows[-limit:]


# ----------------------------------------------------------------------------
# Compte fictif interne
# ----------------------------------------------------------------------------
class SimBroker(Broker):
    name = "sim"

    def __init__(self, data_source, start_cash=1000.0, fee_pct=0.0025, slippage_pct=0.0005):
        self.data = data_source
        self.cash = float(start_cash)
        self.fee = fee_pct
        self.slip = slippage_pct
        self.pos = {}          # symbole -> {"qty", "cost"} (cost = argent dépensé, frais inclus)
        self.last_price = {}

    def bars(self, symbol, limit):
        rows = self.data.bars(symbol, limit)
        if rows:
            self.last_price[symbol] = rows[-1].c
        return rows

    def account(self, prices):
        self.last_price.update({k: v for k, v in prices.items() if v})
        value = sum(p["qty"] * self.last_price.get(s, p["cost"] / p["qty"]) for s, p in self.pos.items() if p["qty"] > 0)
        return {"equity": self.cash + value, "cash": self.cash}

    def positions(self):
        return {s: {"qty": p["qty"], "avg_price": p["cost"] / p["qty"]} for s, p in self.pos.items() if p["qty"] > 1e-12}

    def buy(self, symbol, notional, price):
        notional = min(float(notional), self.cash)
        if notional <= 0:
            raise BrokerError("pas assez d'argent")
        fee = notional * self.fee
        fill = price * (1 + self.slip)
        qty = (notional - fee) / fill
        self.cash -= notional
        p = self.pos.setdefault(symbol, {"qty": 0.0, "cost": 0.0})
        p["qty"] += qty
        p["cost"] += notional
        return {"qty": qty, "price": fill, "fee": fee}

    def sell(self, symbol, qty, price):
        p = self.pos.get(symbol)
        if not p or p["qty"] <= 0:
            raise BrokerError("rien à vendre")
        qty = min(qty, p["qty"])
        fill = price * (1 - self.slip)
        gross = qty * fill
        fee = gross * self.fee
        share = qty / p["qty"]
        p["cost"] -= p["cost"] * share
        p["qty"] -= qty
        self.cash += gross - fee
        if p["qty"] <= 1e-12:
            del self.pos[symbol]
        return {"qty": qty, "price": fill, "fee": fee, "proceeds": gross - fee}

    def dump(self):
        return {"cash": self.cash, "pos": self.pos, "last_price": self.last_price}

    def load(self, data):
        if isinstance(data, dict):
            self.cash = float(data.get("cash", self.cash))
            self.pos = data.get("pos", {})
            self.last_price = data.get("last_price", {})


# ----------------------------------------------------------------------------
# Alpaca (paper trading) — API REST
# ----------------------------------------------------------------------------
class AlpacaBroker(Broker):
    name = "alpaca"

    def __init__(self, key, secret, base_url, data_url, symbols, timeframe_min=15, session=None):
        self.base = base_url
        self.data_url = data_url
        self.tf = timeframe_min
        self.http = session or requests.Session()
        self.headers = {"APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret}
        self.norm = {s.replace("/", ""): s for s in symbols}
        self.raw_qty = {}

    def _req(self, method, url, **kw):
        r = self.http.request(method, url, headers=self.headers, timeout=20, **kw)
        if r.status_code >= 300:
            raise BrokerError(f"Alpaca HTTP {r.status_code} : {r.text[:200]}")
        return r.json()

    def bars(self, symbol, limit):
        start = datetime.now(timezone.utc) - timedelta(minutes=self.tf * (limit + 10))
        data = self._req("GET", f"{self.data_url}/v1beta3/crypto/us/bars", params={
            "symbols": symbol, "timeframe": f"{self.tf}Min", "limit": 1000,
            "start": start.strftime("%Y-%m-%dT%H:%M:%SZ")})
        rows = data.get("bars", {}).get(symbol, [])
        out = [Bar(datetime.fromisoformat(b["t"].replace("Z", "+00:00")).timestamp(),
                   float(b["o"]), float(b["h"]), float(b["l"]), float(b["c"]), float(b.get("v", 0)))
               for b in rows]
        return out[-limit:]

    def account(self, prices):
        a = self._req("GET", f"{self.base}/v2/account")
        return {"equity": float(a["equity"]), "cash": float(a["cash"])}

    def positions(self):
        out = {}
        for p in self._req("GET", f"{self.base}/v2/positions"):
            sym = self.norm.get(p["symbol"].replace("/", ""))
            if sym and float(p["qty"]) > 0:
                out[sym] = {"qty": float(p["qty"]), "avg_price": float(p["avg_entry_price"])}
                self.raw_qty[sym] = p["qty"]
        return out

    def _wait_fill(self, order_id, fallback_price):
        o = {}
        for _ in range(12):
            o = self._req("GET", f"{self.base}/v2/orders/{order_id}")
            if o.get("status") == "filled":
                break
            if o.get("status") in ("canceled", "expired", "rejected"):
                raise BrokerError(f"ordre {o.get('status')}")
            time.sleep(0.5)
        qty = float(o.get("filled_qty") or 0)
        price = float(o.get("filled_avg_price") or fallback_price)
        return qty, price

    def buy(self, symbol, notional, price):
        o = self._req("POST", f"{self.base}/v2/orders", json={
            "symbol": symbol, "notional": f"{notional:.2f}", "side": "buy",
            "type": "market", "time_in_force": "gtc"})
        qty, fill = self._wait_fill(o["id"], price)
        return {"qty": qty, "price": fill, "fee": 0.0}

    def sell(self, symbol, qty, price):
        raw = self.raw_qty.get(symbol) or f"{qty:.9f}"
        o = self._req("POST", f"{self.base}/v2/orders", json={
            "symbol": symbol, "qty": str(raw), "side": "sell",
            "type": "market", "time_in_force": "gtc"})
        done, fill = self._wait_fill(o["id"], price)
        done = done or qty
        return {"qty": done, "price": fill, "fee": 0.0, "proceeds": done * fill}


def build_broker(cfg):
    if cfg.broker == "alpaca":
        return AlpacaBroker(cfg.alpaca_key, cfg.alpaca_secret, cfg.alpaca_base, cfg.alpaca_data,
                            cfg.symbols, cfg.timeframe_min)
    return SimBroker(KrakenData(cfg.timeframe_min), cfg.start_cash, cfg.fee_pct, cfg.slippage_pct)

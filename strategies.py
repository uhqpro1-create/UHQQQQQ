"""Bibliothèque de stratégies : ~15 familles x grilles de paramètres = 700+ variantes.
Toutes sont « long seulement » (achat / à plat), adaptées au spot crypto.
Une stratégie renvoie, pour chaque bougie, la position visée à la clôture : 1.0 (acheté) ou 0.0 (à plat)."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np

import indicators as ind


class Data:
    """Prix d'un symbole + cache des indicateurs (évite de recalculer 700 fois la même SMA)."""

    def __init__(self, closes, highs=None, lows=None):
        self.c = np.asarray(closes, dtype=float)
        self.h = np.asarray(highs if highs is not None else closes, dtype=float)
        self.l = np.asarray(lows if lows is not None else closes, dtype=float)
        self._cache = {}

    def memo(self, key, fn):
        if key not in self._cache:
            self._cache[key] = fn()
        return self._cache[key]

    def sma(self, n):
        return self.memo(("sma", n), lambda: ind.sma(self.c, n))

    def ema(self, n):
        return self.memo(("ema", n), lambda: ind.ema(self.c, n))

    def std(self, n):
        return self.memo(("std", n), lambda: ind.rolling_std(self.c, n))

    def rsi(self, n):
        return self.memo(("rsi", n), lambda: ind.rsi(self.c, n))

    def atr(self, n):
        return self.memo(("atr", n), lambda: ind.atr(self.h, self.l, self.c, n))

    def stoch(self, n):
        return self.memo(("stoch", n), lambda: ind.stoch_k(self.h, self.l, self.c, n))

    def roc(self, n):
        return self.memo(("roc", n), lambda: ind.roc(self.c, n))

    def hh(self, n):  # plus haut des n bougies précédentes
        return self.memo(("hh", n), lambda: ind.shift(ind.rolling_max(self.h, n)))

    def ll(self, n):  # plus bas des n bougies précédentes
        return self.memo(("ll", n), lambda: ind.shift(ind.rolling_min(self.l, n)))

    def macd(self, f, s, g):
        def calc():
            m = self.ema(f) - self.ema(s)
            return m, ind.ema(m, g)
        return self.memo(("macd", f, s, g), calc)


@dataclass(frozen=True)
class Strategy:
    name: str
    family: str
    params: tuple
    fn: Callable

    def positions(self, d: Data):
        with np.errstate(invalid="ignore", divide="ignore"):  # NaN en début de série : voulu
            return self.fn(d)


def _latch(entry, exit_):
    """Position à état : on entre quand `entry` est vrai, on sort quand `exit_` est vrai."""
    e, x = entry.tolist(), exit_.tolist()
    pos = np.zeros(len(e))
    cur = 0.0
    for i in range(len(e)):
        if cur == 0.0:
            if e[i]:
                cur = 1.0
        elif x[i]:
            cur = 0.0
        pos[i] = cur
    return pos


def _f(a):
    return a.astype(float)


def build_all():
    S = []

    def add(family, params, fn):
        S.append(Strategy(f"{family}({','.join(str(p) for p in params)})", family, tuple(params), fn))

    fasts = [3, 5, 7, 9, 12, 15, 20, 25, 30, 40]
    slows = [20, 30, 40, 50, 60, 80, 100, 120, 150, 200]
    for f in fasts:
        for s in slows:
            if f < s:
                add("sma_cross", (f, s), lambda d, f=f, s=s: _f(d.sma(f) > d.sma(s)))
                add("ema_cross", (f, s), lambda d, f=f, s=s: _f(d.ema(f) > d.ema(s)))

    for n in [10, 15, 20, 30, 40, 50, 60, 80, 100, 150, 200]:
        add("price_sma", (n,), lambda d, n=n: _f(d.c > d.sma(n)))

    for p in [5, 7, 10, 14, 21]:
        for low in [15, 20, 25, 30, 35]:
            for ex in [50, 55, 60, 65, 70]:
                add("rsi_rev", (p, low, ex),
                    lambda d, p=p, low=low, ex=ex: _latch(d.rsi(p) < low, d.rsi(p) > ex))
    for p in [7, 14, 21]:
        for thr in [50, 55, 60, 65]:
            add("rsi_trend", (p, thr), lambda d, p=p, thr=thr: _latch(d.rsi(p) > thr, d.rsi(p) < 50))

    for n in [10, 15, 20, 30, 40, 50]:
        for k in [1.5, 2, 2.5, 3]:
            add("boll_rev", (n, k),
                lambda d, n=n, k=k: _latch(d.c < d.sma(n) - k * d.std(n), d.c >= d.sma(n)))
            add("boll_break", (n, k),
                lambda d, n=n, k=k: _latch(d.c > d.sma(n) + k * d.std(n), d.c < d.sma(n)))

    for f in [5, 8, 12, 16]:
        for s in [17, 21, 26, 35, 50]:
            for g in [5, 9, 13]:
                add("macd", (f, s, g), lambda d, f=f, s=s, g=g: _f(d.macd(f, s, g)[0] > d.macd(f, s, g)[1]))
            add("macd_zero", (f, s), lambda d, f=f, s=s: _f(d.macd(f, s, 9)[0] > 0))

    for en in [10, 15, 20, 30, 40, 55, 80, 100]:
        for ex in [5, 10, 15, 20, 30, 40]:
            if ex < en:
                add("donchian", (en, ex), lambda d, en=en, ex=ex: _latch(d.c > d.hh(en), d.c < d.ll(ex)))

    for n in [3, 5, 8, 12, 16, 20, 30, 40, 60, 80, 100]:
        for thr in [0.0, 0.002, 0.005, 0.01]:
            add("roc", (n, thr), lambda d, n=n, thr=thr: _latch(d.roc(n) > thr, d.roc(n) < 0))

    for n in [10, 20, 30, 50, 80, 120]:
        for en in [-1.0, -1.5, -2.0, -2.5]:
            for ex in [0.0, 0.5]:
                def fn(d, n=n, en=en, ex=ex):
                    with np.errstate(invalid="ignore", divide="ignore"):
                        z = (d.c - d.sma(n)) / d.std(n)
                    return _latch(z < en, z >= ex)
                add("zscore_rev", (n, en, ex), fn)

    for n in [5, 9, 14, 21, 28]:
        for low in [10, 15, 20, 30]:
            for high in [60, 70, 80, 90]:
                add("stoch_rev", (n, low, high),
                    lambda d, n=n, low=low, high=high: _latch(d.stoch(n) < low, d.stoch(n) > high))

    for n in [10, 20, 30, 50, 80]:
        for m in [1.0, 1.5, 2.0, 2.5, 3.0]:
            add("keltner_break", (n, m),
                lambda d, n=n, m=m: _latch(d.c > d.ema(n) + m * d.atr(n), d.c < d.ema(n)))
            add("keltner_rev", (n, m),
                lambda d, n=n, m=m: _latch(d.c < d.ema(n) - m * d.atr(n), d.c >= d.ema(n)))

    for a in [3, 5, 8]:
        for b in [13, 21, 34]:
            for c in [55, 89, 144]:
                add("ema_triple", (a, b, c), lambda d, a=a, b=b, c=c: _f((d.ema(a) > d.ema(b)) & (d.ema(b) > d.ema(c))))

    return S


ALL = build_all()
REGISTRY = {s.name: s for s in ALL}

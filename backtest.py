"""Mini-backtest vectorisé. La position décidée à la clôture de la bougie t est tenue
pendant la bougie suivante ; chaque changement de position coûte `fee`."""
from __future__ import annotations

import numpy as np


def net_returns(pos, closes, fee):
    n = len(closes)
    r = np.zeros(n)
    r[:-1] = closes[1:] / closes[:-1] - 1
    prev = np.concatenate(([0.0], pos[:-1]))
    turn = np.abs(pos - prev)
    return pos * r - fee * turn, turn


def stats(net, turn, pos, a, b):
    seg = net[a:b]
    if len(seg) == 0:
        return {"ret": 0.0, "dd": 0.0, "trades": 0}
    eq = np.cumprod(1 + seg)
    peak = np.maximum.accumulate(np.concatenate(([1.0], eq)))[1:]
    dd = float(((peak - eq) / peak).max())
    trades = int(((turn[a:b] > 0) & (pos[a:b] > 0)).sum())
    return {"ret": float(eq[-1] - 1), "dd": dd, "trades": trades}

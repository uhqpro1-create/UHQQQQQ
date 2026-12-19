"""Indicateurs techniques en numpy. Chaque fonction renvoie un tableau de la même
taille que l'entrée, avec NaN tant que l'indicateur n'est pas calculable."""
from __future__ import annotations

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view


def _nan(n):
    return np.full(n, np.nan)


def sma(x, n):
    out = _nan(len(x))
    if len(x) >= n:
        cs = np.cumsum(np.insert(x, 0, 0.0))
        out[n - 1:] = (cs[n:] - cs[:-n]) / n
    return out


def ema(x, n):
    out = _nan(len(x))
    valid = np.flatnonzero(~np.isnan(x))
    if len(valid) == 0:
        return out
    f = valid[0]
    if len(x) - f < n:
        return out
    a = 2.0 / (n + 1)
    out[f + n - 1] = x[f:f + n].mean()
    for i in range(f + n, len(x)):
        out[i] = a * x[i] + (1 - a) * out[i - 1]
    return out


def rolling_std(x, n):
    out = _nan(len(x))
    if len(x) >= n:
        out[n - 1:] = sliding_window_view(x, n).std(axis=1)
    return out


def rolling_max(x, n):
    out = _nan(len(x))
    if len(x) >= n:
        out[n - 1:] = sliding_window_view(x, n).max(axis=1)
    return out


def rolling_min(x, n):
    out = _nan(len(x))
    if len(x) >= n:
        out[n - 1:] = sliding_window_view(x, n).min(axis=1)
    return out


def shift(x, k=1):
    out = _nan(len(x))
    out[k:] = x[:-k]
    return out


def rsi(x, n):
    out = _nan(len(x))
    if len(x) <= n:
        return out
    d = np.diff(x)
    gain = np.where(d > 0, d, 0.0)
    loss = np.where(d < 0, -d, 0.0)
    ag, al = gain[:n].mean(), loss[:n].mean()
    out[n] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    for i in range(n, len(d)):
        ag = (ag * (n - 1) + gain[i]) / n
        al = (al * (n - 1) + loss[i]) / n
        out[i + 1] = 100.0 if al == 0 else 100 - 100 / (1 + ag / al)
    return out


def atr(h, l, c, n):
    out = _nan(len(c))
    if len(c) < n + 1:
        return out
    pc = shift(c)
    tr = np.maximum(h - l, np.maximum(np.abs(h - pc), np.abs(l - pc)))
    tr[0] = h[0] - l[0]
    out[n - 1] = tr[:n].mean()
    for i in range(n, len(c)):
        out[i] = (out[i - 1] * (n - 1) + tr[i]) / n
    return out


def stoch_k(h, l, c, n):
    hh, ll = rolling_max(h, n), rolling_min(l, n)
    rng = hh - ll
    with np.errstate(invalid="ignore", divide="ignore"):
        k = np.where(rng > 0, (c - ll) / rng * 100.0, 50.0)
    k[np.isnan(hh)] = np.nan
    return k


def roc(c, n):
    out = _nan(len(c))
    if len(c) > n:
        out[n:] = c[n:] / c[:-n] - 1
    return out

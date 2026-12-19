"""Classement quotidien des stratégies, avec validation « hors échantillon » :
une stratégie n'est retenue que si elle gagne sur la première partie des données ET
sur la dernière partie qu'elle n'a pas « vue » (limite le surapprentissage)."""
from __future__ import annotations

from backtest import net_returns, stats


def evaluate(d, strat, fee, lo=100, train_frac=0.6):
    pos = strat.positions(d)
    net, turn = net_returns(pos, d.c, fee)
    n = len(d.c)
    split = lo + int((n - lo) * train_frac)
    return stats(net, turn, pos, lo, split), stats(net, turn, pos, split, n - 1)


def rank(d, strategies, fee, top_k=5, min_trades=2, max_dd=0.06, per_family=2):
    found = []
    for s in strategies:
        try:
            tr, te = evaluate(d, s, fee)
        except Exception:
            continue
        if tr["trades"] < min_trades or te["trades"] < min_trades:
            continue
        if tr["ret"] <= 0 or te["ret"] <= 0 or te["dd"] > max_dd:
            continue
        score = min(tr["ret"], te["ret"]) / max(te["dd"], 0.005)
        found.append({"name": s.name, "family": s.family, "score": round(score, 4),
                      "train": round(tr["ret"], 5), "test": round(te["ret"], 5),
                      "trades": tr["trades"] + te["trades"]})
    found.sort(key=lambda x: -x["score"])
    out, count = [], {}
    for item in found:  # au plus `per_family` stratégies par famille, pour varier
        if count.get(item["family"], 0) >= per_family:
            continue
        count[item["family"]] = count.get(item["family"], 0) + 1
        out.append(item)
        if len(out) >= top_k:
            break
    return out

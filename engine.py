"""Le cerveau du robot : une boucle qui (1) lit les prix, (2) classe les stratégies chaque jour,
(3) fait voter les meilleures, (4) passe les ordres, (5) applique les règles de risque,
(6) prépare ce que le dashboard affiche."""
from __future__ import annotations

import logging
import math
import threading
import time
from types import SimpleNamespace
from datetime import datetime, timezone

from selection import rank
from strategies import ALL, REGISTRY, Data

log = logging.getLogger("engine")

SYMBOLS_CUR = {"EUR": "€", "USD": "$", "GBP": "£"}


def _day(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d")


def _paris(ts):
    try:
        from zoneinfo import ZoneInfo
        return datetime.fromtimestamp(ts, ZoneInfo("Europe/Paris"))
    except Exception:
        return datetime.fromtimestamp(ts, timezone.utc)


class Engine:
    def __init__(self, cfg, broker, store, clock=time.time):
        self.cfg = cfg
        self.broker = broker
        self.store = store
        self.clock = clock
        self.lock = threading.Lock()
        saved = store.get("state")
        usable = isinstance(saved, dict) and saved.get("v") == 1
        if usable and broker.name == "sim":
            was = saved.get("start_cash", saved.get("initial_equity"))
            if was is None or abs(float(was) - cfg.start_cash) > 0.005:
                log.warning("START_CASH a changé (%s -> %s) : le compte fictif repart de zéro.", was, cfg.start_cash)
                usable = False
        self.state = saved if usable else self._new_state()
        self.state["start_cash"] = cfg.start_cash
        if usable and isinstance(self.state.get("broker"), dict):
            broker.load(self.state["broker"])
        ctl = store.get("control")
        self.running = bool(ctl["running"]) if isinstance(ctl, dict) and "running" in ctl else cfg.autostart
        self.view = None
        saved_set = store.get("settings")
        self.settings = self._clean_settings(saved_set if isinstance(saved_set, dict) else {})

    # ------------------------------------------------------------------ utilitaires
    @staticmethod
    def _new_state():
        return {"v": 1, "initial_equity": None, "day": None, "ranks": {}, "daily_equity": {},
                "actions": [], "cooldown": {}, "broker": None, "last_error": None,
                "last_error_ts": 0, "last_cycle": 0, "votes": {}}

    @staticmethod
    def _clean_settings(data, base=None):
        """Réglages modifiables depuis le dashboard : speed run, objectifs (jour/semaine/mois), repos."""
        out = {"speed": False, "rest": True, "goals": {"day": 0.0, "week": 0.0, "month": 0.0}}
        if base:
            out["speed"], out["rest"] = base["speed"], base["rest"]
            out["goals"] = dict(base["goals"])
        if "speed" in data:
            out["speed"] = bool(data["speed"])
        if "rest" in data:
            out["rest"] = bool(data["rest"])
        goals = data.get("goals")
        if isinstance(goals, dict):
            for k in ("day", "week", "month"):
                if k in goals:
                    try:
                        v = float(goals[k])
                    except (TypeError, ValueError):
                        raise ValueError(f"Objectif « {k} » : nombre attendu")
                    if not math.isfinite(v) or v < 0 or v > 1e9:
                        raise ValueError(f"Objectif « {k} » : nombre entre 0 et 1 000 000 000 attendu")
                    out["goals"][k] = round(v, 2)
        return out

    def _params(self):
        c = self.cfg
        if self.settings["speed"]:
            return SimpleNamespace(position_pct=c.speed_position_pct, stop_pct=c.speed_stop_pct,
                                   enter_vote=c.speed_enter_vote, exit_vote=c.exit_vote,
                                   cooldown_min=c.speed_cooldown_min,
                                   daily_target_pct=c.speed_daily_target_pct,
                                   max_daily_loss_pct=c.speed_max_daily_loss_pct)
        return SimpleNamespace(position_pct=c.position_pct, stop_pct=c.stop_pct, enter_vote=c.enter_vote,
                               exit_vote=c.exit_vote, cooldown_min=c.cooldown_min,
                               daily_target_pct=c.daily_target_pct, max_daily_loss_pct=c.max_daily_loss_pct)

    def money(self, x):
        sym = SYMBOLS_CUR.get(self.cfg.currency, self.cfg.currency)
        s = f"{abs(x):,.2f}".replace(",", " ").replace(".", ",")
        return f"{'−' if x < 0 else ''}{s} {sym}"

    @staticmethod
    def qty(q):
        return f"{q:.6f}".rstrip("0").rstrip(".").replace(".", ",") or "0"

    def _log(self, text, now):
        acts = self.state["actions"]
        acts.append({"ts": now, "text": text})
        del acts[:-100]
        log.info(text)

    def _error(self, text, now):
        self.state["last_error"], self.state["last_error_ts"] = text, now
        log.error(text)

    def _label(self, ts, now):
        t, n = _paris(ts), _paris(now)
        days = (n.date() - t.date()).days
        hm = t.strftime("%H:%M")
        if days == 0:
            return f"Aujourd’hui, {hm}"
        if days == 1:
            return f"Hier, {hm}"
        return t.strftime("%d/%m, ") + hm

    # ------------------------------------------------------------------ contrôle
    def set_running(self, value: bool):
        self.running = bool(value)
        self.store.set("control", {"running": self.running})
        with self.lock:
            if self.view is not None:
                self.view = dict(self.view, **self._live())

    def set_settings(self, data):
        """Change speed run / objectifs / repos. Lève ValueError si une valeur est invalide."""
        new = self._clean_settings(data, base=self.settings)
        old_goals = self.settings["goals"]
        self.settings = new
        self.store.set("settings", new)
        for name in ("week", "month"):  # nouvel objectif -> on débloque la période
            per = self.state.get(name)
            if per and new["goals"][name] != old_goals[name]:
                per["locked"] = False
        return new

    def _live(self):
        return {"running": self.running, "speed": self.settings["speed"], "rest": self.settings["rest"],
                "goalsSet": dict(self.settings["goals"])}

    def public_state(self):
        with self.lock:
            return None if self.view is None else dict(self.view, **self._live())

    # ------------------------------------------------------------------ un cycle
    def step(self):
        cfg, st, now = self.cfg, self.state, self.clock()
        tf_s = cfg.timeframe_min * 60
        today = _day(now)

        # 1. prix
        bars, prices, problems = {}, {}, []
        for sym in cfg.symbols:
            try:
                rows = self.broker.bars(sym, 720)
            except Exception as e:  # noqa: BLE001
                problems.append(f"{sym} : {e}")
                continue
            if rows:
                bars[sym], prices[sym] = rows, rows[-1].c
        if problems:
            self._error("Prix indisponibles — " + " ; ".join(problems)[:200], now)

        # 2. compte
        try:
            acct = self.broker.account(prices)
            positions = self.broker.positions()
        except Exception as e:  # noqa: BLE001
            self._error(f"Compte indisponible : {e}", now)
            return
        equity, cash = acct["equity"], acct["cash"]
        if st["initial_equity"] is None:
            st["initial_equity"] = equity

        # 3. nouveau jour (UTC)
        day = st["day"]
        if day is None or day["date"] != today:
            day = st["day"] = {"date": today, "start_equity": equity, "locked": False, "lock_reason": ""}

        # 4. classement quotidien des stratégies
        closed = {s: [b for b in rows if b.t + tf_s <= now] for s, rows in bars.items()}
        for sym, cb in closed.items():
            r = st["ranks"].get(sym)
            if (r is None or r["date"] != today) and len(cb) >= 300:
                d = Data([b.c for b in cb], [b.h for b in cb], [b.l for b in cb])
                items = rank(d, ALL, cfg.fee_pct + cfg.slippage_pct, cfg.top_k)
                st["ranks"][sym] = {"date": today, "items": items}
                log.info("Classement %s : %d stratégies retenues", sym, len(items))

        # 5. règles de risque (jour) et objectifs (jour / semaine / mois)
        p, goals, rest = self._params(), self.settings["goals"], self.settings["rest"]
        for name, key in (("week", datetime.fromtimestamp(now, timezone.utc).strftime("%G-W%V")),
                          ("month", datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m"))):
            per = st.get(name)
            if not isinstance(per, dict) or per.get("key") != key:
                st[name] = {"key": key, "start_equity": equity, "locked": False}
        target = goals["day"] if goals["day"] > 0 else max(cfg.daily_target_min, p.daily_target_pct * day["start_equity"])
        max_loss = p.max_daily_loss_pct * day["start_equity"]
        pnl = equity - day["start_equity"]
        if not day["locked"]:
            if rest and pnl >= target:
                day["locked"], day["lock_reason"] = True, "objectif"
                self._log(f"Objectif du jour atteint ({self.money(pnl)}). Le robot se repose jusqu’à demain.", now)
            elif pnl <= -max_loss:
                day["locked"], day["lock_reason"] = True, "perte"
                self._log(f"Limite de perte du jour atteinte ({self.money(pnl)}). Le robot s’arrête jusqu’à demain.", now)
        for name, label, until in (("week", "de la semaine", "lundi"), ("month", "du mois", "le mois prochain")):
            per, goal = st[name], goals[name]
            gain = equity - per["start_equity"]
            if rest and goal > 0 and not per["locked"] and gain >= goal:
                per["locked"] = True
                self._log(f"Objectif {label} atteint ({self.money(gain)}). Le robot se repose jusqu’à {until}.", now)
        period = next((lab for n, lab in (("week", "de la semaine"), ("month", "du mois"))
                       if rest and st[n]["locked"]), None)
        if day["locked"] or period:
            if day["locked"]:
                why = "objectif du jour atteint" if day["lock_reason"] == "objectif" else "limite de perte du jour"
            else:
                why = f"objectif {period} atteint"
            for sym, pos in list(positions.items()):
                if sym in prices:
                    self._sell(sym, pos, prices[sym], why, now)
        else:
            self._trade(closed, prices, positions, equity, cash, now, p)

        # 6. photo finale
        try:
            acct = self.broker.account(prices)
            positions = self.broker.positions()
            equity, cash = acct["equity"], acct["cash"]
        except Exception as e:  # noqa: BLE001
            self._error(f"Compte indisponible : {e}", now)
        st["daily_equity"][today] = equity
        for k in sorted(st["daily_equity"])[:-60]:
            del st["daily_equity"][k]
        st["last_cycle"] = now
        st["broker"] = self.broker.dump()
        with self.lock:
            self.view = self._make_view(equity, cash, target, max_loss, now, p)
        try:
            self.store.set("state", st)
        except Exception as e:  # noqa: BLE001
            log.error("Sauvegarde impossible : %s", e)

    # ------------------------------------------------------------------ décisions
    def _vote(self, sym, cb):
        items = self.state["ranks"].get(sym, {}).get("items", [])
        if not items or len(cb) < 150:
            return 0.0, 0, len(items)
        d = Data([b.c for b in cb], [b.h for b in cb], [b.l for b in cb])
        longs = sum(1 for it in items if REGISTRY[it["name"]].positions(d)[-1] > 0)
        return longs / len(items), longs, len(items)

    def _trade(self, closed, prices, positions, equity, cash, now, p):
        cfg, st = self.cfg, self.state
        for sym, price in prices.items():
            vote, longs, total = self._vote(sym, closed.get(sym, []))
            st["votes"][sym] = round(vote, 2)
            pos = positions.get(sym)
            holding = pos is not None and pos["qty"] * price >= 0.5
            if holding:
                if price <= pos["avg_price"] * (1 - p.stop_pct):
                    if self._sell(sym, pos, price, "stop-loss déclenché", now):
                        st["cooldown"][sym] = now + p.cooldown_min * 60
                elif self.running and vote < p.exit_vote:
                    self._sell(sym, pos, price, "signal terminé", now)
            elif self.running and total and vote >= p.enter_vote and now >= st["cooldown"].get(sym, 0):
                notional = min(cash * 0.99, equity * p.position_pct)
                if notional >= cfg.min_order:
                    if self._buy(sym, notional, price, longs, total, now):
                        cash -= notional

    def _buy(self, sym, notional, price, longs, total, now):
        try:
            fill = self.broker.buy(sym, notional, price)
        except Exception as e:  # noqa: BLE001
            self._error(f"Achat refusé ({sym}) : {e}", now)
            return False
        q = fill.get("qty") or notional / price
        self._log(f"A acheté {self.qty(q)} {sym.split('/')[0]} pour {self.money(notional)} "
                  f"({longs} stratégies sur {total} d’accord)", now)
        return True

    def _sell(self, sym, pos, price, reason, now):
        try:
            fill = self.broker.sell(sym, pos["qty"], price)
        except Exception as e:  # noqa: BLE001
            self._error(f"Vente refusée ({sym}) : {e}", now)
            return False
        q = fill.get("qty") or pos["qty"]
        proceeds = fill.get("proceeds") or q * price
        gain = proceeds - q * pos["avg_price"]
        res = f"gain de {self.money(gain)}" if gain >= 0 else f"perte de {self.money(-gain)}"
        self._log(f"A vendu {self.qty(q)} {sym.split('/')[0]} pour {self.money(proceeds)} ({res}) — {reason}", now)
        return True

    # ------------------------------------------------------------------ ce que voit le dashboard
    def _make_view(self, equity, cash, target, max_loss, now, p):
        st, day = self.state, self.state["day"]
        goals, rest = self.settings["goals"], self.settings["rest"]
        daily = st["daily_equity"]
        series = [round(daily[k], 2) for k in sorted(daily)][-30:]
        week_gain = equity - st["week"]["start_equity"]
        month_gain = equity - st["month"]["start_equity"]
        lines = []
        if st["last_error"] and now - st["last_error_ts"] < 600:
            lines.append(f"Problème récent : {st['last_error']}")
        if day["locked"]:
            lines.append("Objectif du jour atteint : le robot se repose jusqu’à demain."
                         if day["lock_reason"] == "objectif"
                         else "Limite de perte du jour atteinte : le robot est arrêté jusqu’à demain.")
        elif rest and st["week"]["locked"]:
            lines.append("Objectif de la semaine atteint : le robot se repose jusqu’à lundi.")
        elif rest and st["month"]["locked"]:
            lines.append("Objectif du mois atteint : le robot se repose jusqu’au mois prochain.")
        elif not self.running:
            lines.append("Pause : le robot n’ouvre plus de position (les stop-loss restent actifs).")
        elif st["ranks"] and all(not r["items"] for r in st["ranks"].values()):
            lines.append("Aucune stratégie n’est assez fiable aujourd’hui : le robot attend le bon moment.")
        if self.settings["speed"]:
            lines.append(f"Speed run activé : positions de {p.position_pct * 100:.0f} % du capital, "
                         f"entrée dès {p.enter_vote * 100:.0f} % d’accord, stop-loss à {p.stop_pct * 100:.1f} %. "
                         "Ça peut aller plus vite dans les deux sens.")
        lines.append(f"Objectif du jour : {self.money(target)}. Perte maximale : {self.money(max_loss)}.")
        warn = []
        if equity > 0:
            for key, label, limit, value in (("day", "du jour", 0.02, goals["day"]),
                                             ("week", "de la semaine", 0.10, goals["week"]),
                                             ("month", "du mois", 0.30, goals["month"])):
                if value > limit * equity:
                    warn.append(f"Objectif {label} : {self.money(value)}, soit {value / equity * 100:.0f} % de ton "
                                "argent actuel. Le robot ne peut pas le garantir : il risque surtout de perdre.")
        return {
            "demo": False, "currency": self.cfg.currency,
            "balance": equity, "dayChange": equity - day["start_equity"],
            "invested": max(0.0, equity - cash), "cash": cash,
            "totalGain": equity - st["initial_equity"], "series": series,
            "actions": [{"text": a["text"], "time": self._label(a["ts"], now)} for a in reversed(st["actions"][-20:])],
            "note": " ".join(lines),
            "locked": day["locked"], "votes": dict(st["votes"]),
            "strategies": {s: [i["name"] for i in r["items"]] for s, r in st["ranks"].items()},
            "goals": {"day": target, "week": goals["week"], "month": goals["month"]},
            "progress": {"day": equity - day["start_equity"], "week": week_gain, "month": month_gain},
            "goalWarn": warn,
        }

    # ------------------------------------------------------------------ boucle infinie
    def run_forever(self, stop: threading.Event | None = None):
        stop = stop or threading.Event()
        log.info("Robot démarré : broker=%s, symboles=%s", self.broker.name, self.cfg.symbols)
        while not stop.is_set():
            try:
                self.step()
            except Exception as e:  # noqa: BLE001
                log.exception("Erreur dans le cycle")
                self._error(f"Erreur interne : {e}", self.clock())
            stop.wait(self.cfg.cycle_seconds)

"""Configuration : tout vient des variables d'environnement (voir .env.example)."""
from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass
class Config:
    broker: str            # "sim" ou "alpaca"
    symbols: list
    currency: str
    timeframe_min: int
    cycle_seconds: int
    start_cash: float
    fee_pct: float         # frais par ordre (0.0025 = 0,25 %)
    slippage_pct: float    # glissement de prix par ordre
    min_order: float
    position_pct: float    # part du capital par position
    stop_pct: float        # stop-loss
    daily_target_min: float
    daily_target_pct: float
    max_daily_loss_pct: float
    top_k: int
    enter_vote: float
    exit_vote: float
    cooldown_min: int
    autostart: bool
    database_url: str
    data_dir: str
    port: int
    dashboard_password: str
    alpaca_key: str
    alpaca_secret: str
    alpaca_base: str
    alpaca_data: str
    self_ping: bool
    external_url: str
    speed_position_pct: float
    speed_stop_pct: float
    speed_enter_vote: float
    speed_cooldown_min: int
    speed_daily_target_pct: float
    speed_max_daily_loss_pct: float


def load_config(env=None) -> Config:
    e = os.environ if env is None else env

    def s(name, default=""):
        return str(e.get(name, default)).strip()

    def f(name, default):
        return float(e.get(name, default))

    def i(name, default):
        return int(float(e.get(name, default)))

    def b(name, default):
        v = e.get(name)
        return default if v is None else str(v).strip().lower() in ("1", "true", "yes", "oui", "on")

    key, secret = s("ALPACA_KEY_ID"), s("ALPACA_SECRET_KEY")
    broker = s("BROKER", "auto").lower()
    if broker == "auto":
        broker = "alpaca" if key and secret else "sim"
    if broker not in ("sim", "alpaca"):
        raise ValueError("BROKER doit valoir auto, sim ou alpaca")

    default_symbols = "BTC/USD,ETH/USD,SOL/USD" if broker == "alpaca" else "BTC/EUR,ETH/EUR,SOL/EUR"
    symbols = [x.strip().upper() for x in s("SYMBOLS", default_symbols).split(",") if x.strip()]
    currency = s("CURRENCY", "USD" if broker == "alpaca" else "EUR").upper()

    start_cash = f("START_CASH", 1000)
    return Config(
        broker=broker,
        symbols=symbols,
        currency=currency,
        timeframe_min=i("TIMEFRAME_MIN", 15),
        cycle_seconds=i("CYCLE_SECONDS", 60),
        start_cash=start_cash,
        fee_pct=f("FEE_PCT", 0.0025),
        slippage_pct=f("SLIPPAGE_PCT", 0.0005),
        min_order=f("MIN_ORDER", min(10.0, start_cash * 0.1)),  # petit capital -> petits ordres
        position_pct=f("POSITION_PCT", 0.30),
        stop_pct=f("STOP_PCT", 0.015),
        daily_target_min=f("DAILY_TARGET_MIN", min(2.0, start_cash * 0.005)),
        daily_target_pct=f("DAILY_TARGET_PCT", 0.002),
        max_daily_loss_pct=f("MAX_DAILY_LOSS_PCT", 0.01),
        top_k=i("TOP_K", 5),
        enter_vote=f("ENTER_VOTE", 0.6),
        exit_vote=f("EXIT_VOTE", 0.4),
        cooldown_min=i("COOLDOWN_MIN", 30),
        autostart=b("AUTOSTART", True),
        database_url=s("DATABASE_URL"),
        data_dir=s("DATA_DIR", "data"),
        port=i("PORT", 10000),
        dashboard_password=s("DASHBOARD_PASSWORD"),
        alpaca_key=key,
        alpaca_secret=secret,
        alpaca_base=s("ALPACA_BASE_URL", "https://paper-api.alpaca.markets").rstrip("/"),
        alpaca_data=s("ALPACA_DATA_URL", "https://data.alpaca.markets").rstrip("/"),
        self_ping=b("SELF_PING", True),
        external_url=s("RENDER_EXTERNAL_URL").rstrip("/"),
        speed_position_pct=f("SPEED_POSITION_PCT", 0.60),
        speed_stop_pct=f("SPEED_STOP_PCT", 0.025),
        speed_enter_vote=f("SPEED_ENTER_VOTE", 0.40),
        speed_cooldown_min=i("SPEED_COOLDOWN_MIN", 10),
        speed_daily_target_pct=f("SPEED_DAILY_TARGET_PCT", 0.01),
        speed_max_daily_loss_pct=f("SPEED_MAX_DAILY_LOSS_PCT", 0.04),
    )

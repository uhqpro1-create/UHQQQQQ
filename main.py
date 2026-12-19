"""Point d'entrée : démarre le robot (thread) et le dashboard (serveur web)."""
import logging
import os
import threading

from brokers import build_broker
from config import load_config
from engine import Engine
from server import self_ping, serve
from store import Store


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s : %(message)s")
    cfg = load_config()
    if not cfg.dashboard_password:
        logging.warning("DASHBOARD_PASSWORD est vide : ton dashboard est visible par tous ceux qui ont le lien !")
    store = Store(cfg.database_url, cfg.data_dir)
    engine = Engine(cfg, build_broker(cfg), store)
    threading.Thread(target=engine.run_forever, daemon=True, name="robot").start()
    if cfg.self_ping and cfg.external_url:
        threading.Thread(target=self_ping, args=(cfg.external_url,), daemon=True, name="ping").start()
    serve(engine, cfg.port, cfg.dashboard_password, os.path.dirname(os.path.abspath(__file__)))


if __name__ == "__main__":
    main()

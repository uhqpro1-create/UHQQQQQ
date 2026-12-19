# Robot de trading + dashboard (Render)

Un seul service Render fait tout : il affiche ton dashboard **et** fait tourner le robot (en argent fictif).

**Le robot ne trade jamais avec de l'argent réel.** Il est branché soit sur un compte fictif interne, soit sur le compte « paper trading » d'Alpaca (argent fictif aussi).

## Ce qu'il fait
- Toutes les 60 s : lit les prix (bougies de 15 min) de BTC, ETH, SOL.
- Chaque jour : teste **744 stratégies** (15 familles : croisements de moyennes, RSI, Bollinger, MACD, Donchian, momentum, etc.) et garde les 5 meilleures par crypto. Une stratégie n'est retenue que si elle gagne sur la période d'entraînement **et** sur la période de validation. Si aucune n'est assez fiable, le robot **ne trade pas** ce jour-là.
- Les stratégies retenues votent : achat si au moins 60 % sont « acheteuses », vente sous 40 %.
- Règles de risque : stop-loss (−1,5 %), 30 % du capital par position, **objectif du jour** (le plus grand de 2 € ou 0,2 % du capital : il grandit avec le capital, sans doubler les mises), **perte maximale du jour** (1 %). Objectif ou limite atteints : tout est vendu et le robot se repose jusqu'à demain (minuit UTC).
- Le dashboard se met à jour toutes les 10 s. Le bouton « Mettre en pause » empêche d'ouvrir de nouvelles positions (les stop-loss restent actifs).

## Speed run et objectifs (dashboard)
- **Capital de départ** : `START_CASH` (10 dans `render.yaml`). Si tu le changes, le compte fictif repart de zéro automatiquement.
- **Speed run** (bouton, désactivable à tout moment) : positions de 60 % du capital, entrée dès 40 % de stratégies d'accord, pause de 10 min après un stop-loss, stop-loss à 2,5 %, objectif du jour 1 % du capital, perte max du jour 4 %. Plus rapide dans les deux sens : il peut aussi perdre plus vite, et il paie plus de frais. Réglable avec les variables `SPEED_*` (voir `.env.example`).
- **Objectifs** jour / semaine / mois (en devise, 0 = aucun ; pour le jour, 0 = automatique). Barres de progression en direct. Case « se reposer quand un objectif est atteint » : le robot vend tout et attend la période suivante. La perte max du jour s'applique toujours.
- Les objectifs ne rendent pas le robot plus malin : ils fixent seulement quand il s'arrête. Le dashboard prévient si un objectif est très ambitieux par rapport à ton capital.
- Réglages enregistrés dans la base (ils survivent aux redémarrages). API : `POST /api/settings` `{speed, rest, goals:{day,week,month}}`.

## Mise en ligne sur Render (≈ 15 min)
1. **Compte Alpaca (broker d'entraînement, gratuit)** : alpaca.markets → créer un compte **« Paper Trading »** (juste un e-mail, aucune pièce d'identité) → dans le tableau de bord paper, « Generate API keys » → note `Key ID` et `Secret`. Option : « Reset account » pour choisir un capital fictif réaliste (ex. 1000).
   *Tu peux sauter cette étape : sans clés, le robot utilise un compte fictif interne avec les vrais prix Kraken.*
2. **GitHub** : crée un dépôt privé et envoie-y le contenu de ce dossier.
3. **Render** : New → Blueprint → choisis ton dépôt → Render lit `render.yaml` et crée le service + la base Postgres.
4. Dans le service → **Environment** : renseigne `DASHBOARD_PASSWORD` (obligatoire : sinon ton dashboard est public) et, si tu as un compte Alpaca, `ALPACA_KEY_ID` et `ALPACA_SECRET_KEY`.
5. Ouvre l'adresse `https://<ton-service>.onrender.com` (identifiant : n'importe quoi, mot de passe : le tien).
6. **Garder le robot éveillé** : un service gratuit s'endort après 15 min sans visite, et le robot s'arrête avec. Crée un moniteur gratuit sur uptimerobot.com qui appelle `https://<ton-service>.onrender.com/health` toutes les 5 min. (Le service essaie aussi de s'appeler lui-même, mais ce n'est pas garanti.)

## À savoir (limites Render gratuit)
- 750 h/mois par compte : un service qui tourne 24h/24 consomme ~720–744 h : ça passe, mais pas deux services.
- La base Postgres gratuite **expire au bout de 30 jours** : recrée-en une (ou passe en payant) et remets `DATABASE_URL`. L'historique est perdu, pas ton compte Alpaca.
- Le service peut redémarrer à tout moment : l'état (positions simulées, historique) est repris depuis la base.

## En local
```
pip install -r requirements.txt
python -m unittest discover -s tests -t .      # 20 tests
python tools/rank_now.py BTC/EUR               # quelles stratégies passent aujourd'hui (internet requis)
DASHBOARD_PASSWORD=test python main.py         # http://localhost:10000
```

## Fichiers
- `main.py` : démarre le robot (thread) + le serveur web.
- `bot/engine.py` : cerveau (cycle, risque, ordres, données du dashboard).
- `bot/strategies.py` : les 744 stratégies. `bot/selection.py` + `bot/backtest.py` : classement avec validation.
- `bot/brokers.py` : simulation interne (prix Kraken) et Alpaca paper.
- `bot/server.py` : API `/api/state`, `/api/bot`, `/health` + mot de passe.
- `bot/store.py` : Postgres (Render) ou SQLite (local).
- `static/index.html` : le dashboard.

## Honnêteté sur les gains
Sur des prix purement aléatoires, ce robot **perd** (~ −3 % sur 22 jours, à cause des frais) : il n'y a pas d'argent facile. Aucun objectif quotidien n'est garanti. Laisse-le tourner plusieurs semaines en fictif avant de penser à autre chose, et ne mets jamais d'argent que tu ne peux pas perdre.

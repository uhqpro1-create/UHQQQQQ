# Passation (pour le prochain Claude)

## Contexte utilisateur
Francophone, débutant, écrit vite et familièrement. Veut un bot de trading + un dashboard, **tout sur Render**, avec un broker d'entraînement (argent fictif). Part de ~1 € sur PayPal (irréaliste : PayPal n'est pas un broker, et 1 € est mangé par les frais ; il a été prévenu). Objectif de départ « 2 €/jour minimum puis ça grandit » : prévenu qu'aucun gain n'est garanti ; on a remplacé « doubler les mises » (martingale) par un objectif qui grandit avec le capital.
Préférences : réponses en français simple et courtes ; dashboard **noir et bleu**, **police basique**, bannière d'animé (isagi) **en entier** avec le solde posé dessus ; chiffres **en direct**, jamais d'exemples.

## État du projet
Tout est dans ce zip. Un seul service Render (plan free) = serveur web (stdlib) + thread du robot + Postgres free. Broker : Alpaca paper (si clés) sinon SimBroker interne avec prix publics Kraken. Voir README.md.

**Testé hors ligne (20 tests OK)** : stratégies (744, pas de look-ahead), backtest, sélection, moteur (stop-loss, objectif, perte max, pause, reprise après redémarrage), serveur + mot de passe, store SQLite.
**NON testé en vrai (pas d'internet dans mon environnement)** : appels réels à Alpaca et à Kraken (testés seulement avec de fausses réponses au format documenté), Postgres (psycopg2), le déploiement Render (`render.yaml`), le keep-alive.
Résultat important : sur des prix aléatoires le robot perd ~3 % en 22 jours (frais). Il n'a pas d'« edge » prouvé.

## Mis à jour (déploiement réel)
Déployé sur Render par blueprint ; les fichiers sont à PLAT dans le dépôt GitHub de l'utilisateur (pas de dossiers `bot/` ni `static/`, imports `from engine import ...`). Logs réels : Kraken OK, broker=sim, classement OK. UptimeRobot configuré sur /health. Ajouté : speed run + objectifs jour/semaine/mois (25 tests OK). Postgres non vérifié. La version « package » (dossiers + tests) est la source ; le zip à plat est généré en réécrivant les imports.

## À faire ensuite (par ordre)
1. Aider l'utilisateur à déployer et lire les logs Render ; corriger ce qui casse (endpoints Alpaca/Kraken, `render.yaml`, Postgres).
2. Vérifier avec `python tools/rank_now.py BTC/EUR` que les données réelles se chargent.
3. Après 2–4 semaines de fictif : analyser les trades, les frais, quelles familles servent vraiment ; ne pas passer en réel si ce n'est pas rentable.
4. Idées : page « stratégies du jour » dans le dashboard, alertes, frais réels Alpaca, backtest plus long.

## Prompt à donner au prochain Claude
```
Salut ! Je continue un projet commencé avec un autre Claude : un robot de trading en argent FICTIF avec un dashboard, hébergés ensemble sur Render. Je te joins trading-bot.zip : lis d'abord HANDOFF.md et README.md dedans.

Ce qui existe : un service Render gratuit (serveur web + robot dans un thread + Postgres gratuit), 744 stratégies classées chaque jour avec validation, règles de risque (stop-loss, objectif du jour, perte max), broker Alpaca « paper trading » (ou simulation interne avec les prix Kraken), et un dashboard noir et bleu avec ma bannière.

Ce qui n'a PAS été testé en vrai : les appels à Alpaca/Kraken, Postgres et le déploiement Render.

Ce que je veux maintenant : [ICI : ce qui se passe, par exemple « j'ai déployé et voici l'erreur des logs : ... » ou « mon dashboard affiche ... »].

Règles : parle-moi en français simple et court, sois honnête (aucun gain n'est garanti, on reste en argent fictif), garde le style du dashboard (noir et bleu, police basique, chiffres en direct, jamais d'exemples), et dis-moi ce que tu as testé ou non.
```

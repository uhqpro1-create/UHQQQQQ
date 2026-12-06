# Bot basique

Bot Discord (préfixe `+`) : panel Components V2, tickets (avec « en attente » et transcripts), logs, modération, niveaux, jail, giveaways, etc. Utilise `+panel` (owners) pour tout configurer et `+help` pour la liste des commandes.

Tous les fichiers sont à la racine (pas de sous-dossier) : `index.js`, `bot.js`, `commands.js`, `db.js`, `extras.js`, `giveaway.js`, `jail.js`, `keys.js`, `logs.js`, `panel.js`, `perms.js`, `protect.js`, `tickets.js`, `ui.js`, `xp.js`, `package.json`, `config.json`, `render.yaml`, `.gitignore`.

## 1. Créer le bot sur Discord
1. https://discord.com/developers/applications > ton application > **Bot**
2. Active **SERVER MEMBERS INTENT** et **MESSAGE CONTENT INTENT**
3. **Reset Token** puis copie le token (ne le partage jamais, ne le mets jamais dans un fichier du dépôt)
4. Invite le bot avec la permission **Administrateur**

## 2. Mettre le code sur GitHub
Avec Git :
```
git init
git add .
git commit -m "bot"
git branch -M main
git remote add origin https://github.com/TON_PSEUDO/TON_REPO.git
git push -u origin main
```
Le `.gitignore` empêche d'envoyer `node_modules`, `data` et `config.local.json`. Si tu envoies les fichiers à la main sur le site de GitHub, n'envoie pas ces trois-là et vérifie qu'aucun token n'apparaît dans un fichier.

## 3. Héberger sur Render (gratuit)
1. https://render.com > **New** > **Web Service** > connecte ton dépôt GitHub
2. Runtime **Node**, Build Command `npm install`, Start Command `npm start`, plan **Free**
3. **Environment** > ajoute `TOKEN` = le token du bot
4. Deploy

Le plan gratuit met le service en veille après 15 min sans visite : le bot a un auto-ping toutes les 10 min, et tu peux ajouter une sécurité en créant un moniteur gratuit sur https://uptimerobot.com qui visite l'URL de ton service toutes les 5 min.

## 4. Garder la config (important sur Render gratuit)
Render gratuit **efface le disque à chaque redémarrage ou redéploiement** : sans sauvegarde externe, tous les réglages du panel, niveaux et giveaways seraient perdus. Le bot peut les sauvegarder dans un Gist GitHub privé :
1. https://gist.github.com > crée un **secret gist** avec un fichier nommé `db.json` et le contenu `{}`
2. Copie l'identifiant dans l'URL du gist (la longue suite de lettres/chiffres)
3. https://github.com/settings/tokens > **Generate new token (classic)** > coche seulement `gist`
4. Sur Render, ajoute `GIST_ID` (l'identifiant) et `GITHUB_TOKEN` (le token GitHub)

Le bot recharge ses données au démarrage et les sauvegarde quelques secondes après chaque changement.

## Variables d'environnement
| Nom | Rôle |
|---|---|
| `TOKEN` | token du bot (obligatoire) |
| `OWNERS` | IDs owners supplémentaires séparés par des virgules (optionnel, `config.json` contient déjà ton ID) |
| `GIST_ID`, `GITHUB_TOKEN` | sauvegarde de la config (voir plus haut) |

## Lancer en local (optionnel)
Crée `config.local.json` (ignoré par Git) :
```
{ "token": "TON_TOKEN" }
```
puis dans un terminal : `npm install` puis `npm start`.

## Panel (`+panel`, 11 pages)
Accueil, Protections, Owners, Permissions, Messages/Bienvenue/Autorôle, Tickets, Rank et statut, Outils (fast ping, vérification), Niveaux, Jail, Logs.

## Tickets
Boutons ou menu déroulant. Dans un ticket, le staff a Fermer, Renommer et **En attente** : le ticket passe en attente (salon renommé `attente-...`, la personne est prévenue), le bouton devient **Reprendre**. `+attente` liste les tickets en attente. À la fermeture, un transcript est envoyé dans le salon de logs (et en MP au créateur si l'option est activée dans le panel).

## Jail
Le bot doit être invité sur le serveur ennemi pour voir ses membres.

## Keys
- `+keyP` envoie dans le salon le panel public : **Valider ma key** (la personne entre sa key, une demande s'ouvre dans un ticket pour les admins des keys qui font Valider ou Refuser) et **Voir ma key** (affiche ses keys en privé).
- `+keyA` ouvre l'administration en privé (seul l'admin voit les keys) : créer des keys (attribuées tout de suite ou non, jusqu'à 10 d'un coup), attribuer une key à **une seule personne**, réinitialiser une validation. Les **owners** seuls peuvent retirer une attribution ou supprimer une key.
- Page 12 du `+panel` : admins des keys (rôles), rôle donné à la validation, catégorie des tickets, message et image du panel `+keyP`. Les actions sont aussi loggées (type Keys).
- Le message de vérification (`+verif`) se modifie page 8 du panel (titre, message, image, texte du bouton).

# Bot basique

Bot Discord (préfixe `+`) : panel Components V2, tickets (avec « en attente » et transcripts), logs, modération, niveaux, jail, giveaways, etc. Utilise `+panel` (owners) pour tout configurer et `+help` pour la liste des commandes.

Tous les fichiers sont à la racine (pas de sous-dossier) : `index.js`, `bot.js`, `commands.js`, `db.js`, `extras.js`, `giveaway.js`, `jail.js`, `keys.js`, `logs.js`, `panel.js`, `perms.js`, `protect.js`, `tickets.js`, `ui.js`, `xp.js`, `voice.js`, `rolepanel.js`, `avis.js`, `package.json`, `config.json`, `render.yaml`, `.gitignore`.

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

## Panel (`+panel`, 17 pages, avec menu pour aller à une page)
Accueil, Protections (anti-spam, invites, liens, mentions, raid), Owners, Permissions, Messages/Bienvenue/Autorôle, Tickets, Rank, Outils (fast ping, vérification), Niveaux, Jail, Logs, Keys, Statut du bot, Vocaux perso, Types de tickets, Panel de rôles, Avis.

## Tickets
Boutons ou menu déroulant. Chaque **type de ticket** peut avoir son **rôle staff** et sa **catégorie** (page 15) : le rôle est pingé à l'ouverture et seul lui (avec les owners) voit le ticket. Seuls le staff et les owners peuvent fermer un ticket.
- États : **Ouvert**, **En attente** (salon `attente-...`), **En cours** (salon `encours-...`).
- Quand un staff écrit dans un ticket en attente, le bot **ping la personne** et passe le ticket **en cours**. Le bouton **En attente** le remet en attente, **Reprendre** le remet en cours.
- **Choix de la langue** : dans `+panel` > Tickets, bouton **Langue FR/EN** (ON/OFF). Si activé, chaque nouveau ticket affiche d'abord « Language / Langue » avec 🇫🇷 et 🇬🇧 ; la personne (ou le staff) choisit, puis le message du ticket, les boutons et les notifications passent dans la langue choisie.
- `+attente` liste les tickets en attente. À la fermeture, transcript dans les logs (et en MP si activé).

## Vocal permanent
`+panel` > Vocaux perso > **Vocal où le bot reste connecté** : le bot rejoint ce salon et y reste (il se reconnecte tout seul). Vider le menu le fait partir. Nécessite `npm install` (modules `@discordjs/voice`, `@snazzah/davey`, `libsodium-wrappers`) et la permission Voir + Se connecter sur le salon.

## Keys
- `+keyP` : panel public **Valider ma key** / **Voir ma key**. La validation est **automatique** (sans staff) : une key valide et libre, ou attribuée à la personne, est validée tout de suite et donne le ou les rôles choisis (par défaut dans le panel, ou propres à chaque key dans `+keyA`). Retirer, supprimer ou réinitialiser une key retire ses rôles. Une key appartient à une seule personne.
- `+keyA` : administration en privé (créer, attribuer, réinitialiser). Seuls les owners retirent ou suppriment une key. Pour chaque key tu choisis dans le panel :
  - à la création (**Créer une key**), après le formulaire, tu écris l'**ID du rôle** que donne la key dans le formulaire (plusieurs IDs possibles, séparés par un espace ou une virgule) et la key est créée tout de suite ; si tu laisses ce champ vide, un écran te laisse choisir le rôle (et les salons) dans des menus, puis tu cliques sur **Créer** ;
  - les **rôles** qu'elle donne (jusqu'à 10, vide = rôles par défaut du panel Keys) ;
  - les **salons ou catégories** auxquels elle donne accès (jusqu'à 10) : le bot ajoute une permission propre à la personne (voir, écrire, historique, se connecter, parler) et la retire quand la key est réinitialisée, retirée ou supprimée. Un accès que tu as réglé à la main n'est jamais touché.
  - Si la key est déjà validée, les changements de rôles et de salons sont appliqués tout de suite.
  - La liste montre qui possède chaque key, son statut et le nombre de rôles / salons.

## Panel de rôles et avis
- `+rolepanel` : les membres choisissent leurs rôles avec des boutons ou un menu (option « un seul rôle »). Les rôles de modération/administration sont refusés.
- `+avis` : panel avec un bouton **Laisser un avis** (note 1 à 5 + commentaire), l'avis est publié en direct dans le salon choisi.

## Statut du bot (owner du bot)
Page 13 : ON / Maintenance / OFF, type (joue, regarde, écoute, stream...), présence, texte, lien du stream, rotation de textes. Commandes : `+statut <texte>`, `+stream <texte> [lien twitch/youtube]`.

## Autres
`+kick`, `+warn` (3 avertissements = mute 1 h), `+warns`, `+clearwarns`, `+vkick`, `+snipe`, `+buy` (juste un bouton 🛒 qui ouvre un ticket « Buy »), `+israel` (salon piège : message = ban + messages des 7 derniers jours supprimés, `+israel off` pour couper), vocaux perso (join to create), anti-raid, `+dmall speed`, `+msg`, `+lock`, `+giveaway`, niveaux, jail, logs.
Aucun pied de message par défaut (champ `footer` de `config.json`, vide = rien).


## Mémoire du bot

Le bot crée (si besoin) un salon privé `bot-basique-data` et y garde un message avec `db.json` en pièce jointe, mis à jour après chaque changement. Au démarrage il relit ce fichier et récupère tous ses réglages, même si Render a effacé le disque. Ne supprime pas ce salon et ne donne pas accès aux membres (il contient les keys). Le Gist GitHub (`GIST_ID` / `GITHUB_TOKEN`) reste possible en plus.

## Conversations staff (`+staff`)

`+staff` envoie un panneau, tout le reste se fait avec des boutons.

- **💬 New conversation** : tu choisis la personne dans un menu, tu écris un premier message (optionnel), et le bot lui écrit en MP en embed au nom du serveur, sans révéler qui du staff écrit. Un salon privé est créé.
- Dans ce salon, tout ce que le staff écrit est envoyé en MP (embed anonyme au nom du serveur, images et fichiers inclus ; le salon garde qui a répondu). `//` au début = note interne. Les réponses de la personne reviennent dans le salon avec ses photos et fichiers.
- Si quelqu'un écrit au bot en MP, une conversation s'ouvre toute seule.
- Boutons de chaque conversation : **Take / Release**, **Close**, **Full conversation** (un `.txt`, réservé au staff).
- **⚙️ Settings** (admins) : menu du rôle staff, menu de la catégorie, bouton pour activer ou couper les MP entrants. Sans réglage, le rôle staff et la catégorie des tickets sont utilisés.
- À la fermeture : transcript dans les logs (type Tickets), puis le salon est supprimé.

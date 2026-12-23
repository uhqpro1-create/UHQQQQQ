const {
  ButtonStyle: BS, ChannelType, RoleSelectMenuBuilder, UserSelectMenuBuilder, ChannelSelectMenuBuilder,
  StringSelectMenuBuilder
} = require('discord.js');
const { db, g, save } = require('./db');
const { card, msg, row, btn, modal, EPH } = require('./ui');
const { CMDS, isOwner, isGlobalOwner } = require('./perms');
const tickets = require('./tickets');
const voice = require('./voice');
const bot = require('./bot');
const jail = require('./jail');
const rolepanel = require('./rolepanel');
const dmbtn = require('./dmbtn');
const { log } = require('./logs');

const { parse, format, MAX_MUTE } = require('./dur');
const PAGE_NAMES = ['Accueil', 'Protections', 'Owners', 'Permissions', 'Messages et bienvenue', 'Tickets', 'Rank', 'Outils', 'Dog', 'Jail', 'Logs', 'Modération', 'Statut du bot', 'Vocaux perso', 'Types de tickets', 'Panel de rôles', 'Message privé (DM)', 'Mariage', 'Niveaux'];
const N = PAGE_NAMES.length;
const typeSel = new Map(); // id du serveur -> type de ticket choisi
const curType = (guild, gc) => { const o = gc.ticket.options.slice(0, 25); const s = typeSel.get(guild.id); return o.includes(s) ? s : o[0]; };
const pageState = new Map(); // id du message -> page
const permSel = new Map();   // id du serveur -> commande choisie
const STYLES = ['v2', 'embed', 'plain'];
const STYLE_LABEL = { v2: 'Components V2', embed: 'Embed', plain: 'Texte simple' };

const R = (id) => `<@&${id}>`;
const U = (id) => `<@${id}>`;
const list = (ids, f) => (ids.length ? ids.map(f).join(' ') : '*Aucun*');
const tog = (id, label, on) => btn(id, `${label} : ${on ? 'ON' : 'OFF'}`, on ? BS.Success : BS.Danger);

function roleSel(guild, id, placeholder, ids, max = 25) {
  const s = new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(0).setMaxValues(max);
  const d = ids.filter((x) => guild.roles.cache.has(x)).slice(0, max);
  if (d.length) s.setDefaultRoles(d);
  return row(s);
}
function chanSel(guild, id, placeholder, cur, types) {
  const s = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(types).setMinValues(0).setMaxValues(1);
  if (cur && guild.channels.cache.has(cur)) s.setDefaultChannels([cur]);
  return row(s);
}
function chanMulti(guild, id, placeholder, cur, types, max = 10) {
  const s = new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(types).setMinValues(0).setMaxValues(max);
  const d = cur.filter((x) => guild.channels.cache.has(x)).slice(0, max);
  if (d.length) s.setDefaultChannels(d);
  return row(s);
}
function nav(p) {
  return row(
    btn(`nav:${(p + N - 1) % N}`, '◀'),
    btn('nav:x', `${p + 1} / ${N}`).setDisabled(true),
    btn(`nav:${(p + 1) % N}`, '▶')
  );
}

const PAGES = [
  // 0 Accueil
  (guild, gc) => ({
    title: `Panel : ${guild.name}`,
    body: [
      'Utilise les flèches pour naviguer entre les pages.',
      '',
      `**Owners** : ${gc.owners.length + 1}+`,
      `**Protections actives** : ${Object.values(gc.protect).filter(Boolean).length}/5`,
      `**Bienvenue** : ${gc.welcome.on ? 'ON' : 'OFF'}  |  **Autorôle** : ${gc.autorole.length ? 'ON' : 'OFF'}`,
      `**Tickets** : ${gc.ticket.mode === 'menu' ? 'menu déroulant' : 'boutons'}`,
      `**Style des messages** : ${STYLE_LABEL[gc.style]}`,
      `**Sauvegarde des réglages** : ${process.env.GIST_ID && process.env.GITHUB_TOKEN ? 'Gist actif' : '**aucune** (sur Render gratuit, les réglages sont perdus à chaque redémarrage)'}`,
      `**Logs** : ${gc.logs ? `<#${gc.logs}>` : '*non réglés*'}`,
      '',
      `Préfixe : \`${gc.prefix}\`  |  \`${gc.prefix}help\` pour la liste des commandes`
    ].join('\n'),
    rows: []
  }),
  // 1 Protections
  (guild, gc) => ({
    title: 'Protections',
    body: `Rôles protégés (immunisés aux protections, ban et mute) : ${list(gc.protectedRoles, R)}\nLes owners sont toujours immunisés.`,
    rows: [
      row(tog('pr:spam', 'Anti-spam', gc.protect.spam), tog('pr:invites', 'Anti-invites', gc.protect.invites),
        tog('pr:links', 'Anti-liens', gc.protect.links), tog('pr:mentions', 'Anti-mentions', gc.protect.mentions), tog('pr:raid', 'Anti-raid', gc.protect.raid)),
      roleSel(guild, 'pr:roles', 'Rôles protégés', gc.protectedRoles)
    ]
  }),
  // 2 Owners
  (guild, gc) => ({
    title: 'Owners',
    body: `Les owners ont tous les droits sur le bot et le panel.\n\nOwners ajoutés : ${list(gc.owners, U)}\nPropriétaire du serveur : ${U(guild.ownerId)} (toujours owner)\n\nSélectionne les membres ci-dessous pour définir la liste (désélectionne pour retirer).`,
    rows: [(() => {
      const s = new UserSelectMenuBuilder().setCustomId('ow:users').setPlaceholder('Owners du serveur').setMinValues(0).setMaxValues(10);
      const d = gc.owners.slice(0, 10);
      if (d.length) s.setDefaultUsers(d);
      return row(s);
    })()]
  }),
  // 3 Permissions
  (guild, gc) => {
    const sel = permSel.get(guild.id) || 'ban';
    const lines = Object.keys(CMDS).map((c) => `\`${gc.prefix}${c}\` : ${(gc.perms[c] || []).length ? list(gc.perms[c], R) : '*permission Discord par défaut*'}`);
    return {
      title: 'Permissions des commandes',
      body: `Choisis une commande puis les rôles autorisés. Sans rôle réglé, la permission Discord par défaut s'applique.\n\n${lines.join('\n')}`,
      rows: [
        row(new StringSelectMenuBuilder().setCustomId('pm:cmd').setPlaceholder('Commande')
          .addOptions(Object.keys(CMDS).map((c) => ({ label: `${gc.prefix}${c}`, value: c, default: c === sel })))),
        roleSel(guild, 'pm:roles', `Rôles autorisés pour ${gc.prefix}${sel}`, gc.perms[sel] || [])
      ]
    };
  },
  // 4 Messages
  (guild, gc) => ({
    title: 'Messages, bienvenue et autorôle',
    body: [
      `**Style** (bienvenue, dmall) : ${STYLE_LABEL[gc.style]}`,
      `**Style de ${gc.prefix}msg** : ${STYLE_LABEL[gc.msgStyle || 'embed']}`,
      `**Bienvenue** : ${gc.welcome.on ? 'ON' : 'OFF'} dans ${gc.welcome.channel ? `<#${gc.welcome.channel}>` : '*aucun salon*'}`,
      `Message : ${gc.welcome.message}`,
      `*Variables : {user} {server} {count}. Pour un emoji du serveur, colle sa forme brute (voir \`${gc.prefix}emojis\`).*`,
      `**Autorôle** : ${list(gc.autorole, R)}`
    ].join('\n'),
    rows: [
      row(btn('ms:style', `Style : ${STYLE_LABEL[gc.style]}`), btn('ms:msgstyle', `${gc.prefix}msg : ${STYLE_LABEL[gc.msgStyle || 'embed']}`), tog('ms:wtoggle', 'Bienvenue', gc.welcome.on), btn('ms:wedit', 'Modifier le message')),
      chanSel(guild, 'ms:wchan', 'Salon de bienvenue', gc.welcome.channel, [ChannelType.GuildText]),
      roleSel(guild, 'ms:autorole', 'Autorôle (donné à l\'arrivée)', gc.autorole, 5)
    ]
  }),
  // 5 Tickets
  (guild, gc) => {
    const t = gc.ticket;
    const open = tickets.ticketChannels(guild), wait = tickets.waitingChannels(guild), prog = tickets.progressChannels(guild);
    return {
      title: 'Tickets',
      body: [
        `**Mode** : ${t.mode === 'menu' ? 'Menu déroulant' : 'Boutons'}`,
        `**Titre** : ${t.title}`,
        `**Message** : ${t.message}`,
        `**Image** : ${t.image || '*aucune*'}`,
        `**Types** : ${t.options.join(', ')}`,
        `**Catégorie par défaut** : ${t.category ? `<#${t.category}>` : '*celle du salon du panel*'}`,
        `**Rôle staff par défaut** : ${t.staffRole ? R(t.staffRole) : '*aucun*'}`,
        `**Choix de la langue (🇫🇷 / 🇬🇧)** : ${t.lang ? 'ON' : 'OFF'}`,
        `**Ouverts** : ${open.size}  |  **En attente** : ${wait.size}  |  **En cours** : ${prog.size}  |  **Transcript en MP** : ${t.dm ? 'ON' : 'OFF'}`,
        wait.size ? `En attente : ${[...wait.values()].map((c) => `${c}`).join(' ')}` : null
      ].filter(Boolean).join('\n'),
      rows: [
        row(btn('tkc:mode', `Mode : ${t.mode === 'menu' ? 'Menu' : 'Boutons'}`), btn('tkc:edit', 'Modifier le texte'), tog('tkc:dm', 'Transcript MP', t.dm), tog('tkc:lang', 'Langue FR/EN', t.lang)),
        chanSel(guild, 'tkc:cat', 'Catégorie des tickets', t.category, [ChannelType.GuildCategory]),
        roleSel(guild, 'tkc:staff', 'Rôle staff', t.staffRole ? [t.staffRole] : [], 1),
        chanSel(guild, 'tkc:send', 'Envoyer le panel dans...', null, [ChannelType.GuildText])
      ]
    };
  },
  // 6 Rank
  (guild, gc) => ({
    title: 'Rank',
    body: `**Rôles attribuables avec \`${gc.prefix}rank\`** : ${list(gc.rankRoles, R)}\nLes owners peuvent donner n'importe quel rôle sous le bot.`,
    rows: [roleSel(guild, 'rk:roles', `Rôles attribuables avec ${gc.prefix}rank`, gc.rankRoles)]
  }),
  // 7 Outils
  (guild, gc) => ({
    title: 'Outils',
    body: [
      `**Fast ping** : à chaque arrivée, le membre est mentionné dans ces salons puis le message est supprimé tout de suite.`,
      `Salons : ${list(gc.fastping, (c) => `<#${c}>`)}`,
      '',
      `**Vérification** (\`${gc.prefix}verif\` envoie le message) : rôles donnés au clic : ${list(gc.verifyRoles.length ? gc.verifyRoles : (gc.verifyRole ? [gc.verifyRole] : []), R)}  |  rôles retirés : ${list(gc.verifyRemove, R)}`,
      `Titre : ${gc.verify.title || '*aucun*'}\nMessage : ${gc.verify.message}\nImage : ${gc.verify.image || '*aucune*'}  |  Bouton : ${gc.verify.label}`
    ].join('\n'),
    rows: [
      chanMulti(guild, 'ou:fast', 'Salons du fast ping', gc.fastping, [ChannelType.GuildText]),
      roleSel(guild, 'ou:verify', 'Rôles donnés à la vérification', gc.verifyRoles.length ? gc.verifyRoles : (gc.verifyRole ? [gc.verifyRole] : []), 5),
      roleSel(guild, 'ou:unverify', 'Rôles retirés à la vérification (ex : non vérifié)', gc.verifyRemove, 5),
      row(btn('ou:vmsg', 'Modifier le message de vérification'))
    ]
  }),
  // 8 Dog
  (guild, gc) => ({
    title: 'Dog',
    body: [
      `**Rôles autorisés à utiliser \`${gc.prefix}dog\`** : ${list(gc.dogRoles, R)} (les owners le peuvent toujours)`,
      `**Dogs en ce moment** : ${Object.keys(db.dogs?.[guild.id] || {}).length}`,
      '',
      `\`${gc.prefix}dog @membre\` met le pseudo « Pseudo (🐶 de Maître) » et le verrouille. Une personne ne peut avoir qu'un seul maître.`,
      `\`${gc.prefix}undog @membre\` : seulement le maître ou un owner. L'ancien pseudo est remis.`
    ].join('\n'),
    rows: [roleSel(guild, 'dg:roles', 'Rôles autorisés à dog', gc.dogRoles, 10)]
  }),
  // 9 Jail
  (guild, gc) => {
    const J = gc.jail;
    const servers = J.guilds.length
      ? J.guilds.map((id) => { const eg = guild.client.guilds.cache.get(id); return eg ? `${eg.name} (${id}) : bot présent` : `${id} : **bot absent**, invite le bot sur ce serveur`; }).join('\n')
      : '*aucun*';
    return {
      title: 'Jail',
      body: [
        `Le bot donne le rôle jail aux membres présents sur un serveur ennemi. **Le bot doit être invité sur ce serveur** pour le voir.`,
        '',
        `**Jail** : ${J.on ? 'ON' : 'OFF'}  |  **Libération auto** : ${J.auto ? 'ON' : 'OFF'}`,
        `**Rôle** : ${J.role ? R(J.role) : '*non réglé*'}`,
        `**Serveurs ennemis** :\n${servers}`,
        `**Membres jail** : ${(db.jailed[guild.id] || []).length}`
      ].join('\n'),
      rows: [
        row(tog('jl:on', 'Jail', J.on), tog('jl:auto', 'Libération auto', J.auto), btn('jl:srv', 'Ajouter / retirer un serveur'), btn('jl:scan', 'Scanner maintenant')),
        roleSel(guild, 'jl:role', 'Rôle jail', J.role ? [J.role] : [], 1)
      ]
    };
  },
  // 10 Logs
  (guild, gc) => {
    const names = { mod: 'Modération', members: 'Arrivées et départs', messages: 'Messages', tickets: 'Tickets', protect: 'Protections', jail: 'Jail' };
    const on = (k) => gc.logTypes[k] !== false;
    return {
      title: 'Logs',
      body: [
        `**Salon** : ${gc.logs ? `<#${gc.logs}>` : '*non réglé : aucun log ne sera envoyé*'}`,
        ...Object.keys(names).map((k) => `${names[k]} : ${on(k) ? 'ON' : 'OFF'}`),
        '',
        'Les transcripts de tickets fermés sont envoyés dans ce salon (type Tickets).'
      ].join('\n'),
      rows: [
        row(...['mod', 'members', 'messages', 'tickets', 'protect'].map((k) => tog(`lg:t:${k}`, names[k], on(k)))),
        row(tog('lg:t:jail', names.jail, on('jail')), btn('lg:test', 'Envoyer un test')),
        chanSel(guild, 'lg:chan', 'Salon de logs', gc.logs, [ChannelType.GuildText])
      ]
    };
  },
  // 11 Modération
  (guild, gc) => {
    const m = gc.mod;
    return {
      title: 'Modération',
      body: [
        `**Préfixe** : \`${gc.prefix}\``,
        `**Boutons de mute** : ${m.muteTimes.join(', ')}`,
        `**Boutons de ban** : ${m.banTimes.join(', ')}  *(+ Permanent et durée libre)*`,
        `**Warns** : ${m.warnLimit ? `mute ${m.warnMute} à partir de ${m.warnLimit}` : 'pas de mute automatique'}`,
        `**Anti-spam** : ${m.spamCount} messages en ${m.spamSeconds} s → mute ${m.spamMute}`,
        `**Anti-mentions** : à partir de ${m.mentionLimit}`,
        `**Anti-raid** : ${m.raidCount} arrivées en ${m.raidSeconds} s → mute ${m.raidMute}`,
        `**Salon piège (ban auto)** : ${gc.trap?.channel ? `<#${gc.trap.channel}>` : '*aucun*'}`
      ].join('\n'),
      rows: [
        row(btn('mo:times', 'Durées ban / mute'), btn('mo:warn', 'Warns'), btn('mo:spam', 'Anti-spam / mentions'), btn('mo:raid', 'Anti-raid'), btn('mo:prefix', 'Préfixe')),
        chanSel(guild, 'mo:trap', 'Salon piège (vide = désactivé)', gc.trap?.channel, [ChannelType.GuildText])
      ]
    };
  },
  // 12 Statut du bot
  (guild, gc, uid) => {
    const b = bot.cfg();
    const modeLabel = { on: 'ON', maintenance: 'Maintenance', off: 'OFF' };
    if (!isGlobalOwner(uid)) return { title: 'Statut du bot', body: `Statut actuel : ${bot.TYPES[b.type][0]} ${b.status}\n\nRéservé à l'owner du bot.`, rows: [] };
    const sty = (m, ok) => (b.mode === m ? ok : BS.Secondary);
    return {
      title: 'Statut du bot',
      body: [
        `**Mode** : ${modeLabel[b.mode]}  *(OFF : le bot passe hors ligne et ignore tout le monde, Maintenance : seuls les owners du bot peuvent l'utiliser)*`,
        `**Type** : ${bot.TYPES[b.type][0]}  |  **Présence** : ${b.presence}`,
        `**Texte** : ${b.status}`,
        `**Lien du stream** : ${b.url}  *(Twitch ou YouTube, utilisé avec le type Stream)*`,
        `**Rotation** : ${b.rotate ? 'ON' : 'OFF'} : ${b.texts.length ? b.texts.join(' | ') : '*aucun texte*'}  *(change toutes les 30 s)*`,
        `Commandes rapides : \`${gc.prefix}statut <texte>\` et \`${gc.prefix}stream <texte> [lien]\``
      ].join('\n'),
      rows: [
        row(btn('sb:mode:on', 'ON', sty('on', BS.Success)), btn('sb:mode:maintenance', 'Maintenance', sty('maintenance', BS.Primary)), btn('sb:mode:off', 'OFF', sty('off', BS.Danger))),
        row(new StringSelectMenuBuilder().setCustomId('sb:type').setPlaceholder('Type de statut').addOptions(Object.entries(bot.TYPES).map(([k, v]) => ({ label: v[0], value: k, default: k === b.type })))),
        row(new StringSelectMenuBuilder().setCustomId('sb:presence').setPlaceholder('Présence').addOptions(['online', 'idle', 'dnd', 'invisible'].map((k) => ({ label: { online: 'En ligne', idle: 'Inactif', dnd: 'Ne pas déranger', invisible: 'Invisible' }[k], value: k, default: k === b.presence })))),
        row(btn('sb:text', 'Modifier texte et lien'), tog('sb:rotate', 'Rotation', b.rotate), btn('sb:texts', 'Textes de rotation'))
      ]
    };
  },
  // 13 Vocaux perso
  (guild, gc) => ({
    title: 'Vocaux perso',
    body: [
      'Quand quelqu\'un rejoint le salon vocal choisi, le bot lui crée un vocal à son nom, l\'y déplace, et le supprime quand il est vide. Le créateur reçoit des boutons (verrouiller, renommer, limite de places).',
      '',
      `**Salon à rejoindre** : ${gc.vocal.channel ? `<#${gc.vocal.channel}>` : '*non réglé*'}`,
      `**Catégorie** : ${gc.vocal.category ? `<#${gc.vocal.category}>` : '*celle du salon à rejoindre*'}`,
      `**Nom** : ${gc.vocal.name}  *({user} = pseudo)*`,
      '',
      `**Salon où le bot reste connecté** : ${gc.vocal.stay ? `<#${gc.vocal.stay}>` : '*aucun*'}  *(le bot rejoint ce vocal et y reste, vide le menu pour qu\'il parte)*`
    ].join('\n'),
    rows: [
      row(btn('vp:name', 'Modifier le nom')),
      chanSel(guild, 'vp:chan', 'Salon vocal à rejoindre', gc.vocal.channel, [ChannelType.GuildVoice]),
      chanSel(guild, 'vp:cat', 'Catégorie des vocaux', gc.vocal.category, [ChannelType.GuildCategory]),
      chanSel(guild, 'vp:stay', 'Vocal où le bot reste connecté', gc.vocal.stay, [ChannelType.GuildVoice, ChannelType.GuildStageVoice])
    ]
  }),
  // 14 Types de tickets
  (guild, gc) => {
    const t = gc.ticket, opts = t.options.slice(0, 25), cur = curType(guild, gc), x = (t.types[cur] || {});
    const lines = opts.map((o) => { const y = t.types[o] || {}; return `**${o}** : ${y.staffRole ? R(y.staffRole) : '*rôle par défaut*'}  |  ${y.category ? `<#${y.category}>` : '*catégorie par défaut*'}`; });
    return {
      title: 'Types de tickets',
      body: ['Chaque type de ticket peut avoir son propre rôle staff et sa propre catégorie. Le rôle est pingé à l\'ouverture du ticket et seul lui (avec les owners) voit le ticket. Les types se modifient dans la page Tickets.', '', ...lines].join('\n'),
      rows: [
        row(new StringSelectMenuBuilder().setCustomId('tt:type').setPlaceholder('Type de ticket').addOptions(opts.map((o) => ({ label: o.slice(0, 100), value: o.slice(0, 100), default: o === cur })))),
        roleSel(guild, 'tt:staff', `Rôle staff pour ${cur}`.slice(0, 150), x.staffRole ? [x.staffRole] : [], 1),
        chanSel(guild, 'tt:cat', `Catégorie pour ${cur}`.slice(0, 150), x.category, [ChannelType.GuildCategory])
      ]
    };
  },
  // 15 Panel de rôles
  (guild, gc) => {
    const rp = gc.rolepanel;
    return {
      title: 'Panel de rôles',
      body: [
        `**Mode** : ${rp.mode === 'menu' ? 'Menu déroulant' : 'Boutons'}  |  **Un seul rôle à la fois** : ${rp.exclusive ? 'ON' : 'OFF'}`,
        `**Rôles** : ${list(rp.roles, R)}`,
        `**Titre** : ${rp.title}\n**Message** : ${rp.message}\n**Image** : ${rp.image || '*aucune*'}`,
        '',
        `Les rôles avec des permissions de modération ou d'administration sont refusés. \`${gc.prefix}rolepanel\` envoie aussi le panel dans le salon.`
      ].join('\n'),
      rows: [
        row(btn('rc:mode', `Mode : ${rp.mode === 'menu' ? 'Menu' : 'Boutons'}`), tog('rc:excl', 'Un seul rôle', rp.exclusive), btn('rc:edit', 'Modifier le message')),
        roleSel(guild, 'rc:roles', 'Rôles du panel', rp.roles, 25),
        chanSel(guild, 'rc:send', 'Envoyer le panel dans...', null, [ChannelType.GuildText])
      ]
    };
  },
  // 16 Message privé (DM)
  (guild, gc) => {
    const d = gc.dmbtn;
    return {
      title: 'Message privé (DM)',
      body: [
        `**Panel** — Titre : ${d.title}\n**Message** : ${d.message}\n**Libellé du bouton** : ${d.label}\n**Image du panel** : ${d.image || '*aucune*'}`,
        '',
        `**MP envoyé** — Titre : ${d.embedTitle || '*aucun*'}\n**Message** : ${d.embedMessage}\n**Image** : ${d.embedImage || '*aucune*'}`,
        '',
        `Les membres cliquent sur le bouton du panel : le bot leur envoie le message ci-dessus en MP (embed). Variables disponibles : {user}, {server}. \`${gc.prefix}dmbtn\` envoie aussi le panel dans le salon.`
      ].join('\n'),
      rows: [
        row(btn('dc:edit', 'Modifier le panel'), btn('dc:embed', 'Modifier le message MP')),
        chanSel(guild, 'dc:send', 'Envoyer le panel dans...', null, [ChannelType.GuildText])
      ]
    };
  },
  // 17 Mariage
  (guild, gc) => ({
    title: 'Mariage',
    body: [
      `**Rôle donné aux mariés** : ${gc.marryRole ? R(gc.marryRole) : '*aucun*'}`,
      `**Couples (mariés ou non)** : ${Object.keys(db.marriages?.[guild.id] || {}).length / 2}`,
      '',
      `Commandes pour tout le monde : \`${gc.prefix}couple @membre\`, \`${gc.prefix}rupture\`, \`${gc.prefix}marry @membre\`, \`${gc.prefix}divorce\`. Les rôles avec des permissions de modération sont refusés.`
    ].join('\n'),
    rows: [roleSel(guild, 'mg:role', 'Rôle des mariés (vide = aucun)', gc.marryRole ? [gc.marryRole] : [], 1)]
  }),
  // Niveaux
  (guild, gc) => {
    const x = gc.xp;
    const rew = Object.entries(x.rewards).sort((a, b) => a[0] - b[0]).map(([l, r]) => `Niveau ${l} : ${R(r)}`).join('\n') || '*aucune*';
    return {
      title: 'Niveaux (XP)',
      body: [
        `**Système** : ${x.on ? 'ON' : 'OFF'}  |  **XP par message** : ~${x.rate}  |  **Délai** : ${x.cooldown} s`,
        `**Annonce** : ${x.channel ? `<#${x.channel}>` : '*salon du message*'}`,
        `Message : ${x.message}  *(variables {user} {level})*`,
        `**Récompenses de rôle** :\n${rew}`,
        `Commandes : \`${gc.prefix}niveau\`, \`${gc.prefix}classement\`, \`${gc.prefix}classement2\`, \`${gc.prefix}classement3\``
      ].join('\n'),
      rows: [
        row(tog('xp:on', 'Niveaux', x.on), btn('xp:cfg', 'XP et délai'), btn('xp:msg', 'Message de niveau'), btn('xp:rew', 'Récompenses')),
        chanSel(guild, 'xp:chan', 'Salon des annonces de niveau', x.channel, [ChannelType.GuildText])
      ]
    };
  }
];

function view(guild, p, uid) {
  const gc = g(guild.id);
  const d = PAGES[p](guild, gc, uid);
  const jump = row(new StringSelectMenuBuilder().setCustomId('nav:sel').setPlaceholder('Aller à une page...')
    .addOptions(PAGE_NAMES.map((n, k) => ({ label: `${k + 1}. ${n}`, value: String(k), default: k === p }))));
  return msg(card({ title: d.title, body: d.body, rows: [nav(p), jump, ...d.rows] }));
}

async function handle(i) {
  const id = i.customId;
  if (!/^(nav|pr|ow|pm|ms|tkc|rk|sb|vp|ou|dg|mg|xp|jl|lg|mo|tt|rc|dc):/.test(id)) return false;
  if (!i.guild) return true;
  if (!isOwner(i.guild, i.user.id)) { await i.reply({ content: 'Réservé aux owners.', flags: EPH }); return true; }

  const gc = g(i.guild.id);
  const page = () => (i.message ? pageState.get(i.message.id) ?? 0 : 0);
  const refresh = (p = page()) => {
    if (i.message) pageState.set(i.message.id, p);
    return i.update(view(i.guild, p, i.user.id));
  };
  const first = () => i.values[0] || null;

  if (id === 'nav:sel') { await refresh(parseInt(i.values[0], 10)); return true; }
  if (id.startsWith('nav:')) { const p = parseInt(id.split(':')[1], 10); if (!isNaN(p)) await refresh(p); return true; }

  // Protections
  if (['pr:spam', 'pr:invites', 'pr:links', 'pr:mentions', 'pr:raid'].includes(id)) { const k = id.split(':')[1]; gc.protect[k] = !gc.protect[k]; save(); await refresh(); return true; }
  if (id === 'pr:roles') { gc.protectedRoles = [...i.values]; save(); await refresh(); return true; }
  if (id === 'pr:logs') { gc.logs = first(); save(); await refresh(); return true; }

  // Owners
  if (id === 'ow:users') { gc.owners = [...i.values]; save(); await refresh(); return true; }

  // Permissions
  if (id === 'pm:cmd') { permSel.set(i.guild.id, first()); await refresh(); return true; }
  if (id === 'pm:roles') { const c = permSel.get(i.guild.id) || 'ban'; gc.perms[c] = [...i.values]; save(); await refresh(); return true; }

  // Messages
  if (id === 'ms:style') { gc.style = STYLES[(STYLES.indexOf(gc.style) + 1) % STYLES.length]; save(); await refresh(); return true; }
  if (id === 'ms:msgstyle') { gc.msgStyle = STYLES[(STYLES.indexOf(gc.msgStyle || 'embed') + 1) % STYLES.length]; save(); await refresh(); return true; }
  if (id === 'ms:wtoggle') { gc.welcome.on = !gc.welcome.on; save(); await refresh(); return true; }
  if (id === 'ms:wchan') { gc.welcome.channel = first(); save(); await refresh(); return true; }
  if (id === 'ms:autorole') { gc.autorole = [...i.values]; save(); await refresh(); return true; }
  if (id === 'ms:wedit') {
    await i.showModal(modal('ms:wmodal', 'Message de bienvenue', [{ id: 'msg', label: 'Message ({user} {server} {count})', long: true, required: true, max: 1500, value: gc.welcome.message }]));
    return true;
  }
  if (id === 'ms:wmodal') { gc.welcome.message = i.fields.getTextInputValue('msg'); save(); await refresh(); return true; }

  // Tickets
  if (id === 'tkc:mode') { gc.ticket.mode = gc.ticket.mode === 'menu' ? 'buttons' : 'menu'; save(); await refresh(); return true; }
  if (id === 'tkc:lang') { gc.ticket.lang = !gc.ticket.lang; save(); await refresh(); return true; }
  if (id === 'tkc:dm') { gc.ticket.dm = !gc.ticket.dm; save(); await refresh(); return true; }
  if (id === 'tkc:cat') { gc.ticket.category = first(); save(); await refresh(); return true; }
  if (id === 'tkc:staff') { gc.ticket.staffRole = first(); save(); await refresh(); return true; }
  if (id === 'tkc:edit') {
    const t = gc.ticket;
    await i.showModal(modal('tkc:modal', 'Panel de tickets', [
      { id: 'title', label: 'Titre', required: true, max: 200, value: t.title },
      { id: 'message', label: 'Message', long: true, required: true, max: 1500, value: t.message },
      { id: 'image', label: 'Image ou gif (lien, vide = aucune)', max: 500, value: t.image },
      { id: 'options', label: 'Types de ticket (séparés par des virgules)', max: 400, value: t.options.join(', ') }
    ]));
    return true;
  }
  if (id === 'tkc:modal') {
    const t = gc.ticket, f = i.fields;
    t.title = f.getTextInputValue('title');
    t.message = f.getTextInputValue('message');
    t.image = f.getTextInputValue('image').trim() || null;
    t.options = f.getTextInputValue('options').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 25);
    if (!t.options.length) t.options = ['Support'];
    save(); await refresh(); return true;
  }
  if (id === 'tkc:send') {
    const ch = i.guild.channels.cache.get(first());
    if (!ch) { await refresh(); return true; }
    const sent = await tickets.sendPanel(ch).then(() => true).catch(() => false);
    await refresh();
    await i.followUp({ content: sent ? `Panel envoyé dans ${ch}.` : `Impossible d'envoyer dans ${ch} (permissions ?).`, flags: EPH });
    return true;
  }

  // Outils
  if (id === 'ou:vmsg') {
    const v = gc.verify;
    await i.showModal(modal('ou:vmodal', 'Message de vérification', [
      { id: 'title', label: 'Titre (vide = aucun titre)', required: false, max: 200, value: v.title },
      { id: 'message', label: 'Message', long: true, required: true, max: 1500, value: v.message },
      { id: 'image', label: 'Image ou gif (lien, vide = aucune)', max: 500, value: v.image },
      { id: 'label', label: 'Texte du bouton', required: true, max: 80, value: v.label }
    ]));
    return true;
  }
  if (id === 'ou:vmodal') {
    const f = i.fields;
    gc.verify = { title: f.getTextInputValue('title').trim(), message: f.getTextInputValue('message'), image: f.getTextInputValue('image').trim() || null, label: f.getTextInputValue('label') };
    save(); await refresh(); return true;
  }
  if (id === 'ou:fast') { gc.fastping = [...i.values]; save(); await refresh(); return true; }
  if (id === 'ou:verify') { gc.verifyRoles = [...i.values]; gc.verifyRole = null; save(); await refresh(); return true; }
  if (id === 'ou:unverify') { gc.verifyRemove = [...i.values]; save(); await refresh(); return true; }

  // Mariage
  if (id === 'mg:role') {
    const r = i.values[0] ? i.guild.roles.cache.get(i.values[0]) : null;
    if (r && !rolepanel.isSafe(r)) { await i.reply({ content: 'Ce rôle est refusé (permissions de modération ou rôle non attribuable).', flags: EPH }); return true; }
    gc.marryRole = r ? r.id : null; save(); await refresh(); return true;
  }

  // Dog
  if (id === 'dg:roles') { gc.dogRoles = [...i.values]; save(); await refresh(); return true; }

  // Niveaux
  if (id === 'xp:on') { gc.xp.on = !gc.xp.on; save(); await refresh(); return true; }
  if (id === 'xp:chan') { gc.xp.channel = first(); save(); await refresh(); return true; }
  if (id === 'xp:cfg') {
    await i.showModal(modal('xp:cfgmodal', 'Réglages XP', [
      { id: 'rate', label: 'XP moyen par message (1-100)', required: true, max: 3, value: gc.xp.rate },
      { id: 'cd', label: 'Délai entre deux gains (secondes, 0-600)', required: true, max: 3, value: gc.xp.cooldown }
    ]));
    return true;
  }
  if (id === 'xp:cfgmodal') {
    const r = parseInt(i.fields.getTextInputValue('rate'), 10), c = parseInt(i.fields.getTextInputValue('cd'), 10);
    if (r >= 1 && r <= 100) gc.xp.rate = r;
    if (c >= 0 && c <= 600) gc.xp.cooldown = c;
    save(); await refresh(); return true;
  }
  if (id === 'xp:msg') {
    await i.showModal(modal('xp:msgmodal', 'Message de niveau', [{ id: 'msg', label: 'Message ({user} {level})', long: true, required: true, max: 500, value: gc.xp.message }]));
    return true;
  }
  if (id === 'xp:msgmodal') { gc.xp.message = i.fields.getTextInputValue('msg'); save(); await refresh(); return true; }
  if (id === 'xp:rew') {
    await i.showModal(modal('xp:rewmodal', 'Récompense de rôle', [
      { id: 'lvl', label: 'Niveau (1-200)', required: true, max: 3 },
      { id: 'role', label: 'ID du rôle (vide = supprimer la récompense)', max: 25 }
    ]));
    return true;
  }
  if (id === 'xp:rewmodal') {
    const lvl = parseInt(i.fields.getTextInputValue('lvl'), 10);
    const rid = (i.fields.getTextInputValue('role').match(/\d{17,20}/) || [])[0];
    if (lvl >= 1 && lvl <= 200) {
      if (!rid) delete gc.xp.rewards[lvl];
      else if (i.guild.roles.cache.has(rid)) gc.xp.rewards[lvl] = rid;
    }
    save(); await refresh(); return true;
  }

  // Jail
  if (id === 'jl:on') { gc.jail.on = !gc.jail.on; save(); await refresh(); return true; }
  if (id === 'jl:auto') { gc.jail.auto = !gc.jail.auto; save(); await refresh(); return true; }
  if (id === 'jl:role') { gc.jail.role = first(); save(); await refresh(); return true; }
  if (id === 'jl:srv') {
    await i.showModal(modal('jl:srvmodal', 'Serveur ennemi', [{ id: 'sid', label: 'ID du serveur (déjà présent = retiré)', required: true, max: 25 }]));
    return true;
  }
  if (id === 'jl:srvmodal') {
    const sid = (i.fields.getTextInputValue('sid').match(/\d{17,20}/) || [])[0];
    if (sid && sid !== i.guild.id) {
      gc.jail.guilds = gc.jail.guilds.includes(sid) ? gc.jail.guilds.filter((x) => x !== sid) : [...gc.jail.guilds, sid].slice(0, 10);
      save();
    }
    await refresh(); return true;
  }
  if (id === 'jl:scan') {
    await i.deferUpdate();
    await jail.scanGuild(i.client, i.guild).catch(() => {});
    await i.editReply(view(i.guild, page(), i.user.id));
    return true;
  }

  // Logs
  if (id.startsWith('lg:t:')) { const k = id.split(':')[2]; if (k in gc.logTypes) { gc.logTypes[k] = gc.logTypes[k] === false; save(); } await refresh(); return true; }
  if (id === 'lg:chan') { gc.logs = first(); save(); await refresh(); return true; }
  if (id === 'lg:test') {
    await refresh();
    if (!gc.logs) { await i.followUp({ content: 'Choisis d\'abord un salon de logs.', flags: EPH }); return true; }
    await log(i.guild, `Test des logs par ${i.user}.`, '__test');
    await i.followUp({ content: 'Test envoyé.', flags: EPH });
    return true;
  }

  // Modération
  if (id.startsWith('mo:')) {
    const m = gc.mod, v = (k) => i.fields.getTextInputValue(k).trim();
    const num = (k, min, max, old) => { const n = Number(v(k)); return Number.isInteger(n) && n >= min && n <= max ? n : old; };
    const dur = (k, old) => { const ms = parse(v(k)); return ms && ms <= MAX_MUTE ? format(ms) : old; };
    const times = (k, old, max) => { const l = v(k).split(/[ ,;]+/).map(parse).filter((x) => x && x <= max).map(format).slice(0, 5); return l.length ? l : old; };
    const ask = async (mid, title, fields) => { await i.showModal(modal(mid, title, fields.map(([fid, label, value]) => ({ id: fid, label, value: String(value), required: true, max: 100 })))); return true; };
    if (id === 'mo:times') return ask('mo:timesm', 'Durées des boutons', [['mute', 'Mute (5 max, ex : 10m, 1h, 1d)', m.muteTimes.join(', ')], ['ban', 'Ban (5 max, ex : 1h, 1d, 7d)', m.banTimes.join(', ')]]);
    if (id === 'mo:warn') return ask('mo:warnm', 'Warns', [['n', 'Warns avant mute (0 = jamais)', m.warnLimit], ['d', 'Durée du mute (ex : 1h)', m.warnMute]]);
    if (id === 'mo:spam') return ask('mo:spamm', 'Anti-spam et mentions', [['c', 'Nombre de messages (2-50)', m.spamCount], ['s', 'En combien de secondes (1-60)', m.spamSeconds], ['d', 'Durée du mute (ex : 5m)', m.spamMute], ['n', 'Limite de mentions (2-50)', m.mentionLimit]]);
    if (id === 'mo:raid') return ask('mo:raidm', 'Anti-raid', [['c', 'Nombre d\'arrivées (2-100)', m.raidCount], ['s', 'En combien de secondes (1-300)', m.raidSeconds], ['d', 'Durée du mute (ex : 10m)', m.raidMute]]);
    if (id === 'mo:prefix') return ask('mo:prefixm', 'Préfixe', [['p', 'Préfixe (1 à 3 caractères, sans espace)', gc.prefix]]);
    if (id === 'mo:timesm') { m.muteTimes = times('mute', m.muteTimes, MAX_MUTE); m.banTimes = times('ban', m.banTimes, Infinity); }
    else if (id === 'mo:warnm') { m.warnLimit = num('n', 0, 100, m.warnLimit); m.warnMute = dur('d', m.warnMute); }
    else if (id === 'mo:spamm') { m.spamCount = num('c', 2, 50, m.spamCount); m.spamSeconds = num('s', 1, 60, m.spamSeconds); m.spamMute = dur('d', m.spamMute); m.mentionLimit = num('n', 2, 50, m.mentionLimit); }
    else if (id === 'mo:raidm') { m.raidCount = num('c', 2, 100, m.raidCount); m.raidSeconds = num('s', 1, 300, m.raidSeconds); m.raidMute = dur('d', m.raidMute); }
    else if (id === 'mo:prefixm') { const p = v('p'); if (/^\S{1,3}$/.test(p)) gc.prefix = p; }
    else if (id === 'mo:trap') gc.trap = { channel: first() };
    save(); await refresh(); return true;
  }

  // Rank
  if (id === 'rk:roles') { gc.rankRoles = [...i.values]; save(); await refresh(); return true; }

  // Statut du bot (owner du bot)
  if (id.startsWith('sb:')) {
    if (!isGlobalOwner(i.user.id)) { await i.reply({ content: 'Réservé à l\'owner du bot.', flags: EPH }); return true; }
    const b = bot.cfg();
    if (id.startsWith('sb:mode:')) b.mode = id.split(':')[2];
    else if (id === 'sb:type') b.type = first();
    else if (id === 'sb:presence') b.presence = first();
    else if (id === 'sb:rotate') b.rotate = !b.rotate;
    else if (id === 'sb:text') {
      await i.showModal(modal('sb:textmodal', 'Statut du bot', [
        { id: 'text', label: 'Texte du statut', required: true, max: 120, value: b.status },
        { id: 'url', label: 'Lien Twitch ou YouTube (pour le stream)', max: 200, value: b.url }
      ]));
      return true;
    } else if (id === 'sb:texts') {
      await i.showModal(modal('sb:textsmodal', 'Textes de rotation', [{ id: 'texts', label: 'Un texte par ligne (10 max)', long: true, max: 600, value: b.texts.join('\n') }]));
      return true;
    } else if (id === 'sb:textmodal') {
      b.status = i.fields.getTextInputValue('text');
      const u = i.fields.getTextInputValue('url').trim();
      if (/^https?:\/\//.test(u)) b.url = u;
    } else if (id === 'sb:textsmodal') {
      b.texts = i.fields.getTextInputValue('texts').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 10);
    }
    save(); bot.applyPresence(); await refresh(); return true;
  }

  // Vocaux perso
  if (id === 'vp:chan') { gc.vocal.channel = first(); save(); await refresh(); return true; }
  if (id === 'vp:cat') { gc.vocal.category = first(); save(); await refresh(); return true; }
  if (id === 'vp:stay') {
    gc.vocal.stay = first(); save();
    const ok = await voice.stay(i.guild);
    await refresh();
    if (gc.vocal.stay && !ok) await i.followUp({ content: 'Impossible de rejoindre ce vocal (permissions Voir / Se connecter, ou module vocal non installé).', flags: EPH });
    return true;
  }
  if (id === 'vp:name') {
    await i.showModal(modal('vp:namemodal', 'Nom des vocaux', [{ id: 'name', label: 'Nom ({user} = pseudo)', required: true, max: 90, value: gc.vocal.name }]));
    return true;
  }
  if (id === 'vp:namemodal') { gc.vocal.name = i.fields.getTextInputValue('name'); save(); await refresh(); return true; }

  // Types de tickets
  if (id.startsWith('tt:')) {
    const cur = curType(i.guild, gc);
    if (id === 'tt:type') typeSel.set(i.guild.id, first());
    else if (cur) {
      const x = (gc.ticket.types[cur] ||= {});
      if (id === 'tt:staff') x.staffRole = first();
      if (id === 'tt:cat') x.category = first();
    }
    save(); await refresh(); return true;
  }

  // Panel de rôles
  if (id.startsWith('rc:')) {
    const rp = gc.rolepanel;
    if (id === 'rc:mode') rp.mode = rp.mode === 'menu' ? 'buttons' : 'menu';
    else if (id === 'rc:excl') rp.exclusive = !rp.exclusive;
    else if (id === 'rc:roles') {
      const ok = [...i.values].filter((r) => rolepanel.isSafe(i.guild.roles.cache.get(r)));
      const dropped = i.values.length - ok.length;
      rp.roles = ok; save(); await refresh();
      if (dropped) await i.followUp({ content: `${dropped} rôle(s) ignoré(s) : les rôles avec des permissions de modération ou d'administration ne sont pas autorisés.`, flags: EPH });
      return true;
    } else if (id === 'rc:edit') {
      await i.showModal(modal('rc:modal', 'Panel de rôles', [
        { id: 'title', label: 'Titre', required: true, max: 200, value: rp.title },
        { id: 'message', label: 'Message', long: true, required: true, max: 1500, value: rp.message },
        { id: 'image', label: 'Image ou gif (lien, vide = aucune)', max: 500, value: rp.image }
      ]));
      return true;
    } else if (id === 'rc:modal') {
      const f = i.fields;
      rp.title = f.getTextInputValue('title'); rp.message = f.getTextInputValue('message'); rp.image = f.getTextInputValue('image').trim() || null;
    } else if (id === 'rc:send') {
      const ch = i.guild.channels.cache.get(first());
      await refresh();
      if (ch) {
        const sent = await rolepanel.send(ch);
        await i.followUp({ content: sent ? `Panel envoyé dans ${ch}.` : 'Impossible d\'envoyer le panel (choisis d\'abord des rôles, vérifie mes permissions).', flags: EPH });
      }
      return true;
    }
    save(); await refresh(); return true;
  }

  // Message privé (DM)
  if (id.startsWith('dc:')) {
    const d = gc.dmbtn;
    if (id === 'dc:edit') {
      await i.showModal(modal('dc:modal', 'Panel du message privé', [
        { id: 'title', label: 'Titre du panel', required: true, max: 200, value: d.title },
        { id: 'message', label: 'Message du panel', long: true, required: true, max: 1500, value: d.message },
        { id: 'label', label: 'Libellé du bouton', required: true, max: 80, value: d.label },
        { id: 'image', label: 'Image ou gif du panel (lien, vide = aucune)', max: 500, value: d.image }
      ]));
      return true;
    } else if (id === 'dc:modal') {
      const f = i.fields;
      d.title = f.getTextInputValue('title'); d.message = f.getTextInputValue('message');
      d.label = f.getTextInputValue('label'); d.image = f.getTextInputValue('image').trim() || null;
    } else if (id === 'dc:embed') {
      await i.showModal(modal('dc:embedmodal', 'Message envoyé en MP', [
        { id: 'etitle', label: 'Titre du MP (vide = aucun)', max: 200, value: d.embedTitle },
        { id: 'emessage', label: 'Message du MP ({user} {server})', long: true, required: true, max: 1800, value: d.embedMessage },
        { id: 'eimage', label: 'Image ou gif du MP (lien, vide = aucune)', max: 500, value: d.embedImage }
      ]));
      return true;
    } else if (id === 'dc:embedmodal') {
      const f = i.fields;
      d.embedTitle = f.getTextInputValue('etitle').trim() || null;
      d.embedMessage = f.getTextInputValue('emessage'); d.embedImage = f.getTextInputValue('eimage').trim() || null;
    } else if (id === 'dc:send') {
      const ch = i.guild.channels.cache.get(first());
      await refresh();
      if (ch) {
        const sent = await dmbtn.sendPanel(ch).then(() => true).catch(() => false);
        await i.followUp({ content: sent ? `Panel envoyé dans ${ch}.` : 'Impossible d\'envoyer le panel (permissions ?).', flags: EPH });
      }
      return true;
    }
    save(); await refresh(); return true;
  }

  return true;
}

module.exports = { view, handle };

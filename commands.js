const path = require('path');
const { ButtonStyle, PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const { db, g, save } = require('./db');
const { card, msg, info, row, btn, modal, styled, del, EPH } = require('./ui');
const { can, isOwner, isGlobalOwner, CMDS } = require('./perms');
const { log } = require('./logs');
const tickets = require('./tickets');
const extras = require('./extras');
const dog = require('./dog');
const mj = require('./mjail');
const { parse, format, MAX_MUTE } = require('./dur');

const pending = new Map(); // id du panel -> motif
const busyDm = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reply = async (m, text, ms = 0) => { const s = await m.reply(info(text)).catch(() => null); if (s && ms) del(s, ms); return s; };

async function getMember(m, args) {
  const mm = m.mentions.members.first();
  if (mm) return mm;
  const id = (args.match(/\d{17,20}/) || [])[0];
  return id ? m.guild.members.fetch(id).catch(() => null) : null;
}
const reasonOf = (args) => args.replace(/<@!?\d+>|\d{17,20}/, '').trim() || 'Aucune raison';

function targetError(m, t) {
  const gc = g(m.guild.id);
  if (!t) return 'Membre introuvable.';
  if (t.id === m.author.id) return 'Tu ne peux pas te cibler toi-même.';
  if (isOwner(m.guild, t.id)) return 'Cette personne est owner.';
  if (t.roles.cache.some((r) => gc.protectedRoles.includes(r.id))) return 'Ce membre a un rôle protégé.';
  if (t.roles.highest.position >= m.guild.members.me.roles.highest.position) return 'Mon rôle est trop bas pour agir sur ce membre.';
  if (!isOwner(m.guild, m.author.id) && t.roles.highest.position >= m.member.roles.highest.position) return 'Ce membre est au-dessus de toi.';
  return null;
}

// ---------- Ban / mute avec durée au choix ----------
const PENDING_MS = 10 * 60 * 1000;

async function sanction(guild, kind, tid, ms, reason, by, client) {
  const t = await guild.members.fetch(tid).catch(() => null);
  if (!t) return 'Membre introuvable.';
  if (kind === 'mute') {
    if (!ms || ms > MAX_MUTE) return 'Un mute doit durer entre 1s et 28d (limite de Discord).';
    const ok = await t.timeout(ms, reason).then(() => true).catch(() => false);
    if (ok) log(guild, `**Mute** ${format(ms)} : ${t} par ${by}\nMotif : ${reason}`);
    return ok ? `${t} est muet pendant **${format(ms)}**.` : 'Impossible de mute ce membre.';
  }
  const ok = await guild.members.ban(tid, { reason: `${reason} (by ${by.tag || by.user?.tag})` }).then(() => true).catch(() => false);
  if (!ok) return 'Impossible de bannir ce membre.';
  clearTempban(guild.id, tid);
  if (ms) {
    db.tempbans.push({ guild: guild.id, user: tid, until: Date.now() + ms });
    save();
    scheduleUnban(guild.id, tid, ms, client);
  }
  log(guild, `**Ban** ${ms ? format(ms) : 'définitif'} : <@${tid}> par ${by}\nMotif : ${reason}`);
  return `${t.user.tag} est banni${ms ? ` pendant **${format(ms)}**` : ' définitivement'}.`;
}

async function durationPanel(m, kind, target, reason) {
  const mod = g(m.guild.id).mod;
  const id = (v) => `md:${kind}:${target.id}:${m.author.id}:${v}`;
  const presets = [...new Set((kind === 'ban' ? mod.banTimes : mod.muteTimes).map(parse).filter((x) => x))].slice(0, 5);
  const buttons = presets.map((ms) => btn(id(ms), format(ms), ButtonStyle.Primary));
  const others = [btn(id('custom'), 'Durée perso')];
  if (kind === 'ban') others.push(btn(id(0), 'Définitif', ButtonStyle.Danger));
  others.push(btn(`md:cancel:${target.id}:${m.author.id}:0`, 'Annuler'));
  const rows = buttons.length ? [row(...buttons), row(...others)] : [row(...others)];
  pending.set(`${kind}:${target.id}:${m.author.id}`, reason);
  const s = await m.reply(msg(card({ title: kind === 'ban' ? 'Ban' : 'Mute', body: `Cible : ${target}\nRaison : ${reason}\nChoisis la durée. *(ce panneau disparaît dans 60 s)*`, rows })));
  del(s, 60000);
  setTimeout(() => pending.delete(`${kind}:${target.id}:${m.author.id}`), PENDING_MS);
}

// setTimeout est limité à ~24 jours : on découpe les longs bans
const timers = new Map();
function clearTempban(guildId, userId) {
  clearTimeout(timers.get(`${guildId}:${userId}`));
  timers.delete(`${guildId}:${userId}`);
  db.tempbans = db.tempbans.filter((b) => !(b.guild === guildId && b.user === userId));
  save();
}
function scheduleUnban(guildId, userId, ms, client) {
  const k = `${guildId}:${userId}`;
  const step = Math.min(Math.max(0, ms), 2147483647);
  clearTimeout(timers.get(k));
  timers.set(k, setTimeout(async () => {
    if (ms > step) return scheduleUnban(guildId, userId, ms - step, client);
    const guild = client.guilds.cache.get(guildId);
    if (guild) await guild.members.unban(userId, 'Fin du ban temporaire').catch(() => {});
    clearTempban(guildId, userId);
  }, step));
}

function restoreTempbans(client) {
  for (const b of db.tempbans) scheduleUnban(b.guild, b.user, b.until - Date.now(), client);
}

const HELP = [
  ["ban @membre [durée] [raison]", "ban", "Bannir (ex : +ban @x 7d pub), sans durée = boutons"],
  ["unban <id>", "ban", "Débannir"],
  ["mute @membre [durée] [raison]", "mute", "Rendre muet (30s, 10m, 2h, 3d... max 28d)"],
  ["jail <id> [raison]", "jail", "Isoler un membre : il ne voit plus aucun salon"],
  ["unjail <id>", "jail", "Libérer et rendre ses rôles"],
  ["unmute @membre", "mute", "Retirer un mute"],
  ["clear <1-100>", "clear", "Supprimer des messages"],
  ["kick @membre [raison]", "kick", "Expulser un membre"],
  ["warn @membre [raison]", "warn", "Avertir (mute automatique à la limite)"],
  ["warns [@membre]", "warn", "Voir les avertissements"],
  ["clearwarns @membre", "warn", "Effacer les avertissements"],
  ["vkick @membre", "vkick", "Déconnecter un membre du vocal"],
  ["kiss @membre", null, "Demander un bisou"],
  ["couple [@membre]", null, "Se mettre en couple ou voir le statut"],
  ["rupture", null, "Rompre (si pas mariés)"],
  ["marry @membre", null, "Demander son partenaire en mariage"],
  ["divorce", null, "Divorcer"],
  ["adopt @membre", null, "Adopter quelqu’un"],
  ["famille [@membre]", null, "Voir la famille (bouton UNadopt)"],
  ["dog @membre", "dog", "Renommer un membre et verrouiller son pseudo"],
  ["undog @membre", "dog", "Libérer (le maître ou un owner)"],
  ["rank @membre @role", "rank", "Donner / retirer un rôle autorisé"],
  ["dmall [speed] [mention] [@role] <message>", "dmall", "Envoyer un MP à tout le serveur"],
  ["re", "re", "Recréer le salon"],
  ["ticket", "ticket", "Envoyer le panel de tickets"],
  ["buy", "buy", "Envoyer un bouton Acheter qui ouvre un ticket"],
  ["msg <texte> (+ image)", "msg", "Reposter ton message"],
  ["lock / unlock [#salon]", "lock", "Verrouiller / déverrouiller un salon"],
  ["slowmode <secondes>", "slowmode", "Mode lent"],
  ["giveaway <durée> <gagnants> <lot>", "giveaway", "Lancer un giveaway"],
  ["reroll <id du message>", "giveaway", "Tirer un nouveau gagnant"],
  ["rolepanel", "rolepanel", "Envoyer le panel de rôles"],
  ["dmbtn", "dmbtn", "Envoyer le panel MP"],
  ["israel [#salon] / israel off", "israel", "Salon piège : quiconque y écrit est banni"],
  ["snipe", "snipe", "Dernier message supprimé du salon"],
  ["statut <texte> / stream <texte> [lien]", "bot", "Changer le statut du bot"],
  ["verif", "verif", "Envoyer le message de vérification"],
  ["bienvenue", "verif", "Aperçu du message de bienvenue"],
  ["attente", null, "Tickets en attente (staff)"],
  ["classement2", null, "Classement des messages"],
  ["classement3", null, "Classement vocal"],
  ["avatar [@membre]", null, "Voir un avatar"],
  ["userinfo [@membre]", null, "Infos sur un membre"],
  ["serverinfo", null, "Infos sur le serveur"],
  ["ping", null, "Latence du bot"]
];

async function run(m, cmd, args) {
  const gc = g(m.guild.id);
  const P = gc.prefix || '+';

  if (cmd === 'help') {
    const lines = HELP.filter((h) => !h[1] || (h[1] === 'dog' ? dog.canDog(m.member) : h[1] === 'bot' ? isGlobalOwner(m.author.id) : can(m.member, h[1]))).map((h) => `\`${P}${h[0]}\` : ${h[2]}`);
    if (isOwner(m.guild, m.author.id)) lines.unshift(`\`${P}panel\`  : panel de configuration (owners)`);
    lines.push(`\`${P}emojis\`  : liste des emojis du serveur`);
    return m.reply(info(`## Commandes\n${lines.join('\n')}`));
  }

  if (cmd === 'emojis') {
    const list = m.guild.emojis.cache.map((e) => `${e.animated ? '<a:' : '<:'}${e.name}:${e.id}>`);
    if (!list.length) return reply(m, 'Aucun emoji sur ce serveur.');
    return m.reply(info('Copie la forme brute dans tes messages (bienvenue, tickets...) :\n```\n' + list.join('\n').slice(0, 3500) + '\n```'));
  }

  if (cmd === 'panel') {
    if (!isOwner(m.guild, m.author.id)) return; // non-owners : aucune réponse
    const panel = require('./panel');
    return m.reply(panel.view(m.guild, 0, m.author.id));
  }

  if (cmd === 'buy') {
    if (!can(m.member, 'buy')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    await tickets.sendBuyPanel(m.channel);
    return m.delete().catch(() => {});
  }
  if (cmd === 'ticket') {
    if (!can(m.member, 'ticket')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    await tickets.sendPanel(m.channel);
    return m.delete().catch(() => {});
  }

  if (cmd === 're') {
    if (!can(m.member, 're')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const old = m.channel;
    const clone = await old.clone({ reason: `Reset by ${m.author.tag}` });
    await clone.setPosition(old.position).catch(() => {});
    await old.delete();
    const s = await clone.send(info('Salon recréé.'));
    del(s, 5000);
    return log(m.guild, `**Reset** du salon #${clone.name} par ${m.author}`);
  }

  if (cmd === 'clear') {
    if (!can(m.member, 'clear')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const n = parseInt(args, 10);
    if (!n || n < 1 || n > 100) return reply(m, 'Utilisation : `+clear <1-100>`', 5000);
    await m.delete().catch(() => {});
    const done = await m.channel.bulkDelete(n, true).catch(() => null);
    const s = await m.channel.send(info(`${done ? done.size : 0} message(s) supprimé(s).`));
    del(s, 4000);
    return log(m.guild, `**Clear** : ${done ? done.size : 0} message(s) dans ${m.channel} par ${m.author}`);
  }

  if (cmd === 'mute' || cmd === 'ban') {
    if (!can(m.member, cmd)) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    const words = args.replace(/<@!?\d+>|\d{17,20}/, ' ').trim().split(/\s+/);
    const direct = /^(\d+[smhdjw]|perm)$/i.test(words[0] || '') ? parse(words[0]) : null;
    if (direct === null) return durationPanel(m, cmd, t, words.join(' ') || 'Aucune raison');
    return reply(m, await sanction(m.guild, cmd, t.id, direct, words.slice(1).join(' ') || 'Aucune raison', m.author, m.client), 6000);
  }

  if (cmd === 'jail' || cmd === 'unjail') {
    if (!can(m.member, 'jail')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const id = m.mentions.users.first()?.id || (args.match(/\d{17,20}/) || [])[0];
    if (!id) return reply(m, `Utilisation : \`${P}${cmd} <id>\``, 5000);
    if (cmd === 'unjail') return reply(m, await mj.unjail(m.guild, id, m.author.tag), 8000);
    const t = await m.guild.members.fetch(id).catch(() => null);
    const err = t && targetError(m, t);
    if (err) return reply(m, err, 6000);
    return reply(m, await mj.jail(m.guild, id, m.author.tag, reasonOf(args)), 8000);
  }

  if (cmd === 'unmute') {
    if (!can(m.member, 'mute')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = await getMember(m, args);
    if (!t) return reply(m, 'Membre introuvable.', 5000);
    await t.timeout(null).catch(() => {});
    log(m.guild, `**Unmute** : ${t} par ${m.author}`);
    return reply(m, `${t} n’est plus muet.`, 6000);
  }

  if (cmd === 'unban') {
    if (!can(m.member, 'ban')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const id = (args.match(/\d{17,20}/) || [])[0];
    if (!id) return reply(m, 'Utilisation : `+unban <id>`', 5000);
    const ok = await m.guild.members.unban(id).then(() => true).catch(() => false);
    if (ok) clearTempban(m.guild.id, id);
    if (ok) log(m.guild, `**Unban** : <@${id}> par ${m.author}`);
    return reply(m, ok ? `<@${id}> a été débanni.` : 'Impossible de débannir cet ID.', 6000);
  }

  if (cmd === 'dog') {
    if (!dog.canDog(m.member)) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    if (t.user.bot) return reply(m, 'Tu ne peux pas dog un bot.', 5000);
    const already = dog.get(m.guild.id, t.id);
    if (already) return reply(m, `Cette personne est déjà le dog de <@${already.by}>.`, 6000);
    if (!t.manageable) return reply(m, 'Je ne peux pas changer ce pseudo (permission Gérer les pseudos et position de mon rôle).', 8000);
    const byName = dog.get(m.guild.id, m.author.id)?.name || m.member.displayName;
    const nick = dog.dogNick(t.displayName, byName);
    // réservé avant le renommage : deux personnes ne peuvent pas dog en même temps
    dog.list(m.guild.id)[t.id] = { by: m.author.id, old: t.nickname, name: t.displayName, nick };
    const ok = await t.setNickname(nick, `Dog by ${m.author.tag}`).then(() => true).catch(() => false);
    if (!ok) { delete dog.list(m.guild.id)[t.id]; return reply(m, 'Impossible de changer ce pseudo.', 6000); }
    dog.save();
    log(m.guild, `**Dog** : ${t} par ${m.author}`);
    const done = msg(card({ body: `${m.author} a dog ${t} 🐶`, image: 'attachment://dog.gif' }));
    // message + GIF (il reste dans le salon) ; sans la permission d'envoyer des fichiers, le texte part seul
    return m.reply({ ...done, files: [{ attachment: path.join(__dirname, 'dog.gif'), name: 'dog.gif' }] })
      .catch(() => reply(m, `${m.author} a dog ${t} 🐶`));
  }

  if (cmd === 'undog') {
    const id = m.mentions.users.first()?.id || (args.match(/\d{17,20}/) || [])[0];
    if (!id) return reply(m, 'Utilisation : `+undog @membre`', 5000);
    const d = dog.get(m.guild.id, id);
    if (!d) return reply(m, 'Cette personne n’est pas un dog.', 5000);
    if (d.by !== m.author.id && !isOwner(m.guild, m.author.id)) return reply(m, `Seul <@${d.by}> ou un owner peut undog cette personne.`, 6000);
    delete dog.list(m.guild.id)[id];
    const t = await m.guild.members.fetch(id).catch(() => null);
    if (t) {
      const ok = await t.setNickname(d.old, `Undog by ${m.author.tag}`).then(() => true).catch(() => false);
      if (!ok) { dog.list(m.guild.id)[id] = d; return reply(m, 'Impossible de remettre le pseudo (vérifie mes permissions).', 6000); }
    }
    dog.save();
    log(m.guild, `**Undog** : <@${id}> par ${m.author}`);
    return reply(m, `<@${id}> est libre.`, 6000);
  }

  if (cmd === 'rank') {
    if (!can(m.member, 'rank')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = m.mentions.members.first();
    const role = m.mentions.roles.first();
    if (!t || !role) return reply(m, 'Utilisation : `+rank @membre @role`', 5000);
    const owner = isOwner(m.guild, m.author.id);
    if (!owner && !gc.rankRoles.includes(role.id)) return reply(m, 'Ce rôle n’est pas dans la liste des rôles attribuables.', 6000);
    if (role.position >= m.guild.members.me.roles.highest.position) return reply(m, 'Mon rôle est trop bas pour gérer ce rôle.', 6000);
    if (!owner && role.position >= m.member.roles.highest.position) return reply(m, 'Ce rôle est au-dessus de toi.', 6000);
    const has = t.roles.cache.has(role.id);
    await (has ? t.roles.remove(role) : t.roles.add(role)).catch(() => {});
    log(m.guild, `**Rank** : ${role} ${has ? 'retiré à' : 'donné à'} ${t} par ${m.author}`);
    return reply(m, `${role} ${has ? 'retiré à' : 'donné à'} ${t}.`, 6000);
  }

  if (cmd === 'dmall') {
    if (!can(m.member, 'dmall')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    let text = args.trim(), speed = false, withMention = false;
    for (;;) {
      const mt = text.match(/^(speed|mention|ping)\b\s*/i);
      if (!mt) break;
      if (/^speed/i.test(mt[0])) speed = true; else withMention = true;
      text = text.slice(mt[0].length);
    }
    const role = m.mentions.roles.first();
    if (role) text = text.replace(new RegExp(`<@&${role.id}>`, 'g'), '').trim();
    if (!text) return reply(m, 'Utilisation : `+dmall [speed] [mention] [@role] <message>`', 8000);
    if (busyDm.has(m.guild.id)) return reply(m, 'Un envoi est déjà en cours.', 5000);
    busyDm.add(m.guild.id);
    try {
      let members = (await m.guild.members.fetch()).filter((x) => !x.user.bot);
      if (role) members = members.filter((x) => x.roles.cache.has(role.id));
      const all = [...members.values()];
      const status = await m.reply(info(`Envoi ${speed ? 'rapide ' : ''}à ${all.length} membre(s)...`));
      let ok = 0, ko = 0;
      const send = (mem) => mem.send(styled(withMention ? `${mem}\n${text}` : text, gc.style)).then(() => ok++).catch(() => ko++);
      if (speed) {
        for (let k = 0; k < all.length; k += 10) { await Promise.all(all.slice(k, k + 10).map(send)); await sleep(400); }
      } else {
        for (const mem of all) { await send(mem); await sleep(1200); }
      }
      log(m.guild, `**DM all**${speed ? ' (speed)' : ''} par ${m.author} : ${ok} envoyé(s), ${ko} échec(s)`);
      await status.edit(info(`Terminé : **${ok}** envoyé(s), **${ko}** échec(s).`)).catch(() => {});
    } finally { busyDm.delete(m.guild.id); }
    return;
  }

  if (cmd === 'kick') {
    if (!can(m.member, 'kick')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    const reason = reasonOf(args);
    const ok = await t.kick(`${reason} (by ${m.author.tag})`).then(() => true).catch(() => false);
    if (ok) log(m.guild, `**Kick** : ${t.user.tag} par ${m.author}\nMotif : ${reason}`);
    return reply(m, ok ? `${t.user.tag} a été expulsé.` : 'Impossible d’expulser ce membre.', 6000);
  }

  if (cmd === 'warn') {
    if (!can(m.member, 'warn')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    const reason = reasonOf(args);
    const list = ((db.warns[m.guild.id] ||= {})[t.id] ||= []);
    list.push({ reason, by: m.author.id, at: Date.now() });
    save();
    t.send(info(`Tu as reçu un avertissement sur **${m.guild.name}** : ${reason}`)).catch(() => {});
    log(m.guild, `**Warn** : ${t} par ${m.author} (${list.length} au total)\nMotif : ${reason}`);
    let extra = '';
    const { warnLimit, warnMute } = gc.mod;
    const wms = Math.min(parse(warnMute) || 0, MAX_MUTE);
    if (warnLimit && wms && list.length >= warnLimit) { await t.timeout(wms, `${list.length} avertissements`).catch(() => {}); extra = ` (${list.length} avertissements : mute ${format(wms)})`; }
    return reply(m, `${t} a maintenant **${list.length}** avertissement(s)${extra}.`, 8000);
  }

  if (cmd === 'warns') {
    if (!can(m.member, 'warn')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = m.mentions.members.first() || m.member;
    const list = (db.warns[m.guild.id] || {})[t.id] || [];
    if (!list.length) return reply(m, `${t} n’a aucun avertissement.`);
    return m.reply(info(`## Avertissements de ${t.user.username}\n` + list.map((w, k) => `**${k + 1}.** ${w.reason} (par <@${w.by}>, <t:${Math.floor(w.at / 1000)}:R>)`).join('\n')));
  }

  if (cmd === 'clearwarns') {
    if (!can(m.member, 'warn')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = m.mentions.members.first();
    if (!t) return reply(m, 'Utilisation : `+clearwarns @membre`', 5000);
    if (db.warns[m.guild.id]) delete db.warns[m.guild.id][t.id];
    save();
    log(m.guild, `**Warns effacés** : ${t} par ${m.author}`);
    return reply(m, `Avertissements de ${t} effacés.`, 6000);
  }

  if (cmd === 'vkick') {
    if (!can(m.member, 'vkick')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    if (!t.voice.channel) return reply(m, 'Ce membre n’est pas en vocal.', 5000);
    await t.voice.disconnect().catch(() => {});
    log(m.guild, `**Vkick** : ${t} déconnecté du vocal par ${m.author}`);
    return reply(m, `${t} a été déconnecté du vocal.`, 6000);
  }

  return extras.run(m, cmd, args);
}

async function handle(i) {
  if (!i.customId.startsWith('md:')) return false;
  const [, kind, tid, mid, val] = i.customId.split(':');
  if (i.user.id !== mid) { await i.reply({ content: 'Ce panneau n’est pas pour toi.', flags: EPH }); return true; }
  if (kind === 'cancel') { await i.message.delete().catch(() => {}); return true; }
  if (!can(i.member, kind)) { await i.reply({ content: 'Tu ne peux pas utiliser cette commande.', flags: EPH }); return true; }

  if (val === 'custom') {
    await i.showModal(modal(`md:${kind}:${tid}:${mid}:modal`, 'Durée perso', [{ id: 'time', label: kind === 'mute' ? 'Durée (30s, 10m, 2h, 3d, max 28d)' : 'Durée (10m, 2h, 3d, 2w, perm)', required: true, max: 10 }]));
    return true;
  }
  const ms = val === 'modal' ? parse(i.fields.getTextInputValue('time')) : Number(val);
  if (ms === null) { await i.reply({ content: 'Durée invalide. Exemples : 10m, 2h, 3d.', flags: EPH }); return true; }

  await i.deferUpdate();
  const k = `${kind}:${tid}:${mid}`;
  const reason = pending.get(k) || 'Aucune raison';
  pending.delete(k);
  const t = await i.guild.members.fetch(tid).catch(() => null);
  // on revérifie la cible au moment du clic
  const err = targetError({ guild: i.guild, author: i.user, member: i.member }, t);
  if (i.message) await i.message.delete().catch(() => {});
  const s = await i.channel.send(info(err || await sanction(i.guild, kind, tid, ms, reason, i.user, i.client))).catch(() => null);
  if (s) del(s, 6000);
  return true;
}

module.exports = { run, handle, restoreTempbans };

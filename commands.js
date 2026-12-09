const { ButtonStyle, PermissionFlagsBits: P, MessageFlags } = require('discord.js');
const { db, g, save } = require('./db');
const { card, msg, info, row, btn, styled, del, EPH } = require('./ui');
const { can, isOwner, isKeyAdmin, isGlobalOwner, CMDS } = require('./perms');
const { log } = require('./logs');
const tickets = require('./tickets');
const extras = require('./extras');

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
const reasonOf = (args) => args.replace(/<@!?\d+>|\d{17,20}/, '').trim() || 'Aucun motif';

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

async function durationPanel(m, kind, target, reason) {
  const label = kind === 'ban' ? 'Bannir' : 'Mute';
  const buttons = [
    btn(`md:${kind}:${target.id}:${m.author.id}:10`, '10 minutes', ButtonStyle.Primary),
    btn(`md:${kind}:${target.id}:${m.author.id}:30`, '30 minutes', ButtonStyle.Primary)
  ];
  if (kind === 'ban') buttons.push(btn(`md:${kind}:${target.id}:${m.author.id}:0`, 'Définitif', ButtonStyle.Danger));
  buttons.push(btn(`md:cancel:${target.id}:${m.author.id}:0`, 'Annuler'));
  const s = await m.reply(msg(card({ title: label, body: `Cible : ${target}\nMotif : ${reason}\nChoisis la durée. *(ce panel disparaît dans 10 s)*`, rows: [row(...buttons)] })));
  pending.set(s.id, reason);
  del(s, 10000);
  setTimeout(() => pending.delete(s.id), 11000);
}

function scheduleUnban(guildId, userId, ms, client) {
  setTimeout(async () => {
    const guild = client.guilds.cache.get(guildId);
    if (guild) await guild.members.unban(userId, 'Fin du bannissement temporaire').catch(() => {});
    db.tempbans = db.tempbans.filter((b) => !(b.guild === guildId && b.user === userId));
    save();
  }, Math.max(0, ms));
}

function restoreTempbans(client) {
  for (const b of db.tempbans) scheduleUnban(b.guild, b.user, b.until - Date.now(), client);
}

const HELP = [
  ['ban @membre [motif]', 'ban', 'Bannit (10 min, 30 min ou définitif)'],
  ['unban <id>', 'ban', 'Débannit'],
  ['mute @membre [motif]', 'mute', 'Mute (10 ou 30 min)'],
  ['unmute @membre', 'mute', 'Retire le mute'],
  ['clear <1-100>', 'clear', 'Supprime des messages'],
  ['kick @membre [motif]', 'kick', 'Expulse un membre'],
  ['warn @membre [motif]', 'warn', 'Avertit un membre (3 avertissements = mute 1 h)'],
  ['warns [@membre]', 'warn', 'Liste les avertissements'],
  ['clearwarns @membre', 'warn', 'Efface les avertissements'],
  ['vkick @membre', 'vkick', 'Déconnecte un membre du vocal'],
  ['rank @membre @rôle', 'rank', 'Donne / retire un rôle autorisé'],
  ['dmall [speed] [mention] [@rôle] <message>', 'dmall', 'Message privé à tout le serveur (speed = rapide)'],
  ['re', 're', 'Reset le salon'],
  ['ticket', 'ticket', 'Envoie le panel de tickets'],
  ['msg <texte> (+ image)', 'msg', 'Renvoie ton message en embed, à l\'identique'],
  ['lock / unlock [#salon]', 'lock', 'Verrouille / déverrouille un salon (texte ou vocal)'],
  ['slowmode <secondes>', 'slowmode', 'Mode lent'],
  ['giveaway <durée> <gagnants> <lot>', 'giveaway', 'Lance un giveaway (participation par bouton)'],
  ['reroll <id du message>', 'giveaway', 'Retire un gagnant'],
  ['rolepanel', 'rolepanel', 'Envoie le panel de rôles (boutons ou menu)'],
  ['avis', 'avis', 'Envoie le panel pour laisser un avis'],
  ['snipe', 'snipe', 'Dernier message supprimé du salon'],
  ['statut <texte> / stream <texte> [lien]', 'bot', 'Change le statut du bot (owner du bot)'],
  ['keyP', 'keys', 'Envoie le panel public des keys (Valider / Voir ma key)'],
  ['keyA', 'keys', 'Panel admin des keys (créer, attribuer, retirer)'],
  ['verif', 'verif', 'Envoie le message de vérification (bouton)'],
  ['bienvenue', 'verif', 'Aperçu du message de bienvenue'],
  ['attente', null, 'Liste des tickets en attente (staff)'],
  ['level [@membre]', null, 'Ton niveau et ton XP'],
  ['top', null, 'Classement des niveaux'],
  ['avatar [@membre]', null, 'Affiche un avatar'],
  ['userinfo [@membre]', null, 'Infos sur un membre'],
  ['serverinfo', null, 'Infos du serveur'],
  ['ping', null, 'Latence du bot']
];

async function run(m, cmd, args) {
  const gc = g(m.guild.id);

  if (cmd === 'help') {
    const lines = HELP.filter((h) => !h[1] || (h[1] === 'keys' ? isKeyAdmin(m.member) : h[1] === 'bot' ? isGlobalOwner(m.author.id) : can(m.member, h[1]))).map((h) => `\`+${h[0]}\` : ${h[2]}`);
    if (isOwner(m.guild, m.author.id)) lines.unshift('`+panel` : panel de configuration (owners)');
    lines.push('`+emojis` : liste les emojis du serveur (à copier dans tes messages)');
    return m.reply(info(`## Commandes\n${lines.join('\n')}`));
  }

  if (cmd === 'emojis') {
    const list = m.guild.emojis.cache.map((e) => `${e.animated ? '<a:' : '<:'}${e.name}:${e.id}>`);
    if (!list.length) return reply(m, 'Aucun emoji sur ce serveur.');
    return m.reply(info('Copie la forme brute dans tes messages (bienvenue, tickets...) :\n```\n' + list.join('\n').slice(0, 3500) + '\n```'));
  }

  if (cmd === 'panel') {
    if (!isOwner(m.guild, m.author.id)) return reply(m, 'Réservé aux owners.', 5000);
    const panel = require('./panel');
    return m.reply(panel.view(m.guild, 0, m.author.id));
  }

  if (cmd === 'ticket') {
    if (!can(m.member, 'ticket')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    await tickets.sendPanel(m.channel);
    return m.delete().catch(() => {});
  }

  if (cmd === 're') {
    if (!can(m.member, 're')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const old = m.channel;
    const clone = await old.clone({ reason: `Reset par ${m.author.tag}` });
    await clone.setPosition(old.position).catch(() => {});
    await old.delete();
    const s = await clone.send(info('Salon réinitialisé.'));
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
    return durationPanel(m, cmd, t, reasonOf(args));
  }

  if (cmd === 'unmute') {
    if (!can(m.member, 'mute')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = await getMember(m, args);
    if (!t) return reply(m, 'Membre introuvable.', 5000);
    await t.timeout(null).catch(() => {});
    log(m.guild, `**Unmute** : ${t} par ${m.author}`);
    return reply(m, `${t} n'est plus mute.`, 6000);
  }

  if (cmd === 'unban') {
    if (!can(m.member, 'ban')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const id = (args.match(/\d{17,20}/) || [])[0];
    if (!id) return reply(m, 'Utilisation : `+unban <id>`', 5000);
    const ok = await m.guild.members.unban(id).then(() => true).catch(() => false);
    if (ok) log(m.guild, `**Unban** : <@${id}> par ${m.author}`);
    return reply(m, ok ? `<@${id}> a été débanni.` : 'Impossible de débannir cet ID.', 6000);
  }

  if (cmd === 'rank') {
    if (!can(m.member, 'rank')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = m.mentions.members.first();
    const role = m.mentions.roles.first();
    if (!t || !role) return reply(m, 'Utilisation : `+rank @membre @rôle`', 5000);
    const owner = isOwner(m.guild, m.author.id);
    if (!owner && !gc.rankRoles.includes(role.id)) return reply(m, 'Ce rôle n\'est pas dans la liste des rôles attribuables.', 6000);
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
    if (!text) return reply(m, 'Utilisation : `+dmall [speed] [mention] [@rôle] <message>`', 8000);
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
    const ok = await t.kick(`${reason} (par ${m.author.tag})`).then(() => true).catch(() => false);
    if (ok) log(m.guild, `**Kick** : ${t.user.tag} par ${m.author}\nMotif : ${reason}`);
    return reply(m, ok ? `${t.user.tag} a été expulsé.` : 'Impossible d\'expulser ce membre.', 6000);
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
    if (list.length >= 3) { await t.timeout(60 * 60 * 1000, '3 avertissements').catch(() => {}); extra = ' (3 avertissements : mute 1 h)'; }
    return reply(m, `${t} a maintenant **${list.length}** avertissement(s)${extra}.`, 8000);
  }

  if (cmd === 'warns') {
    if (!can(m.member, 'warn')) return reply(m, 'Tu ne peux pas utiliser cette commande.', 5000);
    const t = m.mentions.members.first() || m.member;
    const list = (db.warns[m.guild.id] || {})[t.id] || [];
    if (!list.length) return reply(m, `${t} n'a aucun avertissement.`);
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
    if (!t.voice.channel) return reply(m, 'Ce membre n\'est pas en vocal.', 5000);
    await t.voice.disconnect().catch(() => {});
    log(m.guild, `**Vkick** : ${t} déconnecté du vocal par ${m.author}`);
    return reply(m, `${t} a été déconnecté du vocal.`, 6000);
  }

  return extras.run(m, cmd, args);
}

async function handle(i) {
  if (!i.customId.startsWith('md:')) return false;
  const [, kind, tid, mid, mins] = i.customId.split(':');
  if (i.user.id !== mid) { await i.reply({ content: 'Ce panel ne t\'est pas destiné.', flags: EPH }); return true; }
  if (kind === 'cancel') { await i.message.delete().catch(() => {}); return true; }

  await i.deferUpdate();
  const reason = pending.get(i.message.id) || 'Aucun motif';
  pending.delete(i.message.id);
  const minutes = parseInt(mins, 10);
  const t = await i.guild.members.fetch(tid).catch(() => null);
  await i.message.delete().catch(() => {});
  let text;
  if (!t) text = 'Membre introuvable.';
  else if (kind === 'mute') {
    const ok = await t.timeout(minutes * 60000, reason).then(() => true).catch(() => false);
    text = ok ? `${t} est mute pendant **${minutes} min**.` : 'Impossible de mute ce membre.';
    if (ok) log(i.guild, `**Mute** ${minutes} min : ${t} par ${i.user}\nMotif : ${reason}`);
  } else {
    const ok = await i.guild.members.ban(tid, { reason: `${reason} (par ${i.user.tag})` }).then(() => true).catch(() => false);
    text = ok ? `${t.user.tag} est banni${minutes ? ` pendant **${minutes} min**` : ' définitivement'}.` : 'Impossible de bannir ce membre.';
    if (ok) {
      log(i.guild, `**Ban** ${minutes ? minutes + ' min' : 'définitif'} : <@${tid}> par ${i.user}\nMotif : ${reason}`);
      if (minutes) {
        db.tempbans.push({ guild: i.guild.id, user: tid, until: Date.now() + minutes * 60000 });
        save();
        scheduleUnban(i.guild.id, tid, minutes * 60000, i.client);
      }
    }
  }
  const s = await i.channel.send(info(text)).catch(() => null);
  if (s) del(s, 6000);
  return true;
}

module.exports = { run, handle, restoreTempbans };

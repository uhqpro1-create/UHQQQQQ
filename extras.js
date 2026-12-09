const { ButtonStyle, AttachmentBuilder, EmbedBuilder, ChannelType, MessageFlags } = require('discord.js');
const { g, save } = require('./db');
const { card, msg, info, row, btn, styled, del, color, footer, EPH } = require('./ui');
const { can, isOwner, isGlobalOwner } = require('./perms');
const bot = require('./bot');
const giveaway = require('./giveaway');
const xp = require('./xp');
const tk = require('./tickets');
const keys = require('./keys');
const { log } = require('./logs');
const rolepanel = require('./rolepanel');
const avis = require('./avis');

const verifyRolesOf = (gc) => (gc.verifyRoles && gc.verifyRoles.length ? gc.verifyRoles : (gc.verifyRole ? [gc.verifyRole] : []));
const denied = (m) => m.reply(info('Tu ne peux pas utiliser cette commande.')).then((s) => del(s, 5000)).catch(() => {});

function welcomeText(member) {
  const gc = g(member.guild.id);
  return gc.welcome.message.replace(/{user}/g, `${member}`).replace(/{server}/g, member.guild.name).replace(/{count}/g, member.guild.memberCount);
}

const snipes = new Map();
function noteDelete(m) {
  if (!m.guild || !m.author || m.author.bot || !m.content) return;
  snipes.set(m.channel.id, { author: m.author.id, content: m.content.slice(0, 1500), at: Date.now() });
}

async function run(m, cmd, args) {
  const gc = g(m.guild.id);

  if (['level', 'niveau', 'top', 'leaderboard'].includes(cmd)) return xp.run(m, cmd === 'niveau' ? 'level' : cmd, args);
  if (cmd === 'rolepanel') {
    if (!can(m.member, 'rolepanel')) return denied(m);
    const ok = await rolepanel.send(m.channel);
    if (!ok) return m.reply(info('Choisis d\'abord des rôles dans `+panel` (page Panel de rôles).'));
    return m.delete().catch(() => {});
  }

  if (cmd === 'avis') {
    if (!can(m.member, 'avis')) return denied(m);
    await avis.sendPanel(m.channel);
    return m.delete().catch(() => {});
  }

  if (cmd === 'snipe') {
    if (!can(m.member, 'snipe')) return denied(m);
    const s = snipes.get(m.channel.id);
    if (!s) return m.reply(info('Aucun message supprimé récemment ici.'));
    return m.reply(info(`## Dernier message supprimé\nDe <@${s.author}> <t:${Math.floor(s.at / 1000)}:R>\n${s.content}`));
  }

  if (cmd === 'statut' || cmd === 'stream') {
    if (!isGlobalOwner(m.author.id)) return denied(m);
    const b = bot.cfg();
    let text = args.trim();
    const um = text.match(/(https?:\/\/(?:www\.)?(?:twitch\.tv|youtube\.com)\/\S+)\s*$/i);
    if (um) { b.url = um[1]; text = text.slice(0, um.index).trim(); }
    if (!text) return m.reply(info('Utilisation : `+statut <texte>` ou `+stream <texte> [lien twitch/youtube]`'));
    b.status = text.slice(0, 120); b.type = cmd === 'stream' ? 'streaming' : 'playing'; b.mode = 'on';
    save(); bot.applyPresence();
    return m.reply(info(`Statut mis à jour : ${bot.TYPES[b.type][0]} ${b.status}`));
  }

  if (cmd === 'keyp' || cmd === 'keya') return keys.run(m, cmd);

  if (cmd === 'attente') {
    if (!tk.isStaff(m.member, gc)) return denied(m);
    const w = tk.waitingChannels(m.guild), p = tk.progressChannels(m.guild), all = tk.ticketChannels(m.guild);
    const lines = w.size ? [...w.values()].map((c) => `${c} : <@${(c.topic || '').split(':')[1]}>`).join('\n') : '*aucun ticket en attente*';
    return m.reply(info(`## Tickets en attente\n${lines}\n\n**Tickets ouverts** : ${all.size}  |  **En attente** : ${w.size}  |  **En cours** : ${p.size}`));
  }

  if (cmd === 'giveaway' || cmd === 'reroll') return giveaway.run(m, cmd, args);

  if (cmd === 'msg') {
    if (!can(m.member, 'msg')) return denied(m);
    const att = m.attachments.first();
    if (!args && !att) return m.reply(info('Utilisation : `+msg <texte>` (tu peux joindre une image ou un gif)'));
    const embed = new EmbedBuilder().setColor(color).setFooter({ text: footer });
    if (args) embed.setDescription(args.slice(0, 4000));
    const payload = { embeds: [embed], allowedMentions: { parse: [] } };
    if (att) {
      const name = att.name || 'image.png';
      payload.files = [new AttachmentBuilder(att.url, { name })];
      embed.setImage(`attachment://${name}`);
    }
    await m.channel.send(payload);
    return m.delete().catch(() => {});
  }

  if (cmd === 'lock' || cmd === 'unlock') {
    if (!can(m.member, 'lock')) return denied(m);
    const ch = m.mentions.channels.first() || m.channel;
    const voice = ch.type === ChannelType.GuildVoice || ch.type === ChannelType.GuildStageVoice;
    const lock = cmd === 'lock';
    await ch.permissionOverwrites.edit(m.guild.id, voice ? { Connect: lock ? false : null } : { SendMessages: lock ? false : null }).catch(() => {});
    const s = await m.reply(info(`${ch} ${lock ? 'verrouillé' : 'déverrouillé'}.`));
    return del(s, 6000);
  }

  if (cmd === 'slowmode') {
    if (!can(m.member, 'slowmode')) return denied(m);
    const n = parseInt(args, 10);
    if (isNaN(n) || n < 0 || n > 21600) return m.reply(info('Utilisation : `+slowmode <secondes>` (0 pour retirer)'));
    await m.channel.setRateLimitPerUser(n).catch(() => {});
    return m.reply(info(n ? `Mode lent : **${n} s**.` : 'Mode lent désactivé.'));
  }

  if (cmd === 'verif') {
    if (!can(m.member, 'verif')) return denied(m);
    if (!verifyRolesOf(gc).length) return m.reply(info('Règle d\'abord le rôle de vérification dans `+panel` (page Outils).'));
    await m.channel.send(msg(card({
      title: gc.verify.title, body: gc.verify.message, image: gc.verify.image,
      rows: [row(btn('vf:go', gc.verify.label || 'Se vérifier', ButtonStyle.Primary))], footer: false
    })));
    return m.delete().catch(() => {});
  }

  if (cmd === 'bienvenue') {
    if (!can(m.member, 'verif')) return denied(m);
    return m.channel.send(styled(welcomeText(m.member), gc.style, `${m.member}`));
  }

  if (cmd === 'avatar') {
    const u = m.mentions.users.first() || m.author;
    return m.reply(msg(card({ title: `Avatar de ${u.username}`, body: `[Ouvrir en grand](${u.displayAvatarURL({ size: 1024 })})`, image: u.displayAvatarURL({ size: 1024 }) })));
  }

  if (cmd === 'userinfo') {
    const mem = m.mentions.members.first() || m.member;
    return m.reply(info([
      `## ${mem.user.tag}`,
      `**ID** : ${mem.id}`,
      `**Compte créé** : <t:${Math.floor(mem.user.createdTimestamp / 1000)}:R>`,
      `**A rejoint** : <t:${Math.floor(mem.joinedTimestamp / 1000)}:R>`,
      `**Rôles** : ${mem.roles.cache.filter((r) => r.id !== m.guild.id).map((r) => `${r}`).join(' ') || '*aucun*'}`
    ].join('\n')));
  }

  if (cmd === 'serverinfo') {
    const o = m.guild;
    return m.reply(info([
      `## ${o.name}`,
      `**ID** : ${o.id}`,
      `**Propriétaire** : <@${o.ownerId}>`,
      `**Membres** : ${o.memberCount}`,
      `**Salons** : ${o.channels.cache.size}  |  **Rôles** : ${o.roles.cache.size}`,
      `**Créé** : <t:${Math.floor(o.createdTimestamp / 1000)}:R>`
    ].join('\n')));
  }

  if (cmd === 'ping') return m.reply(info(`Pong : **${m.client.ws.ping} ms**`));
}

async function handle(i) {
  if (await keys.handle(i)) return true;
  if (await rolepanel.handle(i)) return true;
  if (await avis.handle(i)) return true;
  if (await giveaway.handle(i)) return true;
  if (i.isButton() && i.customId === 'vf:go') {
    const gc = g(i.guild.id);
    const roles = verifyRolesOf(gc).filter((r) => i.guild.roles.cache.has(r));
    if (!roles.length) { await i.reply({ content: 'Vérification non configurée : aucun rôle n\'est réglé (voir +panel, page Outils).', flags: EPH }); return true; }
    const add = roles.filter((r) => !i.member.roles.cache.has(r));
    const rem = (gc.verifyRemove || []).filter((r) => i.member.roles.cache.has(r));
    let ok = true;
    try { if (add.length) await i.member.roles.add(add); if (rem.length) await i.member.roles.remove(rem); } catch { ok = false; }
    if (ok) log(i.guild, `**Vérification** : ${i.user} (${roles.length} rôle${roles.length > 1 ? 's' : ''})`, 'members');
    await i.reply({ content: ok ? (add.length || rem.length ? `Tu es vérifié : ${roles.map((r) => `<@&${r}>`).join(' ')}` : 'Tu es déjà vérifié.') : 'Impossible de te donner le rôle (mon rôle est trop bas ?).', flags: EPH });
    return true;
  }
  return false;
}

module.exports = { run, handle, welcomeText, noteDelete };

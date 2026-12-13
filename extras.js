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
const dmbtn = require('./dmbtn');

const verifyRolesOf = (gc) => (gc.verifyRoles && gc.verifyRoles.length ? gc.verifyRoles : (gc.verifyRole ? [gc.verifyRole] : []));
const denied = (m) => m.reply(info('You cannot use this command.')).then((s) => del(s, 5000)).catch(() => {});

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
    if (!ok) return m.reply(info('Pick some roles first in `+panel` (Role panel page).'));
    return m.delete().catch(() => {});
  }

  if (cmd === 'avis') {
    if (!can(m.member, 'avis')) return denied(m);
    await avis.sendPanel(m.channel);
    return m.delete().catch(() => {});
  }

  if (cmd === 'dmbtn' || cmd === 'dmpanel') {
    if (!can(m.member, 'dmbtn')) return denied(m);
    await dmbtn.sendPanel(m.channel);
    return m.delete().catch(() => {});
  }

  if (cmd === 'staff') return require('./mp').command(m);

  if (cmd === 'israel') {
    if (!can(m.member, 'israel')) return denied(m);
    gc.trap = gc.trap || { channel: null };
    if (/^(off|stop|disable)$/i.test(args.trim())) {
      gc.trap.channel = null; save();
      return m.reply(info('Trap channel disabled.'));
    }
    const ch = m.mentions.channels.first() || m.channel;
    gc.trap.channel = ch.id; save();
    await ch.send(msg(card({ title: 'Do not write here', body: 'This channel is a trap. **Any message sent here = instant ban** and your messages from the last 7 days are deleted.' }))).catch(() => {});
    if (ch.id !== m.channel.id) await m.reply(info(`Trap channel set: ${ch}.`)).catch(() => {});
    return m.delete().catch(() => {});
  }

  if (cmd === 'snipe') {
    if (!can(m.member, 'snipe')) return denied(m);
    const s = snipes.get(m.channel.id);
    if (!s) return m.reply(info('No recently deleted message here.'));
    return m.reply(info(`## Last deleted message\nFrom <@${s.author}> <t:${Math.floor(s.at / 1000)}:R>\n${s.content}`));
  }

  if (cmd === 'statut' || cmd === 'stream') {
    if (!isGlobalOwner(m.author.id)) return denied(m);
    const b = bot.cfg();
    let text = args.trim();
    const um = text.match(/(https?:\/\/(?:www\.)?(?:twitch\.tv|youtube\.com)\/\S+)\s*$/i);
    if (um) { b.url = um[1]; text = text.slice(0, um.index).trim(); }
    if (!text) return m.reply(info('Usage: `+statut <text>` or `+stream <text> [twitch/youtube link]`'));
    b.status = text.slice(0, 120); b.type = cmd === 'stream' ? 'streaming' : 'playing'; b.mode = 'on';
    save(); bot.applyPresence();
    return m.reply(info(`Status updated: ${bot.TYPES[b.type][0]} ${b.status}`));
  }

  if (cmd === 'keyp' || cmd === 'keya') return keys.run(m, cmd);

  if (cmd === 'attente') {
    if (!tk.isStaff(m.member, gc)) return denied(m);
    const w = tk.waitingChannels(m.guild), p = tk.progressChannels(m.guild), all = tk.ticketChannels(m.guild);
    const lines = w.size ? [...w.values()].map((c) => `${c} : <@${(c.topic || '').split(':')[1]}>`).join('\n') : '*no waiting tickets*';
    return m.reply(info(`## Waiting tickets\n${lines}\n\n**Open tickets**: ${all.size}  |  **Waiting**: ${w.size}  |  **In progress**: ${p.size}`));
  }

  if (cmd === 'giveaway' || cmd === 'reroll') return giveaway.run(m, cmd, args);

  if (cmd === 'msg') {
    if (!can(m.member, 'msg')) return denied(m);
    const att = m.attachments.first();
    if (!args && !att) return m.reply(info('Usage: `+msg <text>` (you can attach an image or a gif)'));
    const style = gc.msgStyle || 'embed';
    const name = att ? (att.name || 'image.png') : null;
    const files = att ? [new AttachmentBuilder(att.url, { name })] : [];
    let payload;
    if (style === 'plain') {
      payload = { content: (args || '\u200b').slice(0, 2000), files, allowedMentions: { parse: [] } };
    } else if (style === 'v2') {
      payload = { ...msg(card({ body: args || '\u200b', image: att ? `attachment://${name}` : null })), files };
    } else {
      const embed = new EmbedBuilder().setColor(color);
      if (footer) embed.setFooter({ text: footer });
      if (args) embed.setDescription(args.slice(0, 4000));
      if (att) embed.setImage(`attachment://${name}`);
      payload = { embeds: [embed], files, allowedMentions: { parse: [] } };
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
    const s = await m.reply(info(`${ch} ${lock ? 'locked' : 'unlocked'}.`));
    return del(s, 6000);
  }

  if (cmd === 'slowmode') {
    if (!can(m.member, 'slowmode')) return denied(m);
    const n = parseInt(args, 10);
    if (isNaN(n) || n < 0 || n > 21600) return m.reply(info('Usage: `+slowmode <seconds>` (0 to remove)'));
    await m.channel.setRateLimitPerUser(n).catch(() => {});
    return m.reply(info(n ? `Slowmode: **${n} s**.` : 'Slowmode disabled.'));
  }

  if (cmd === 'verif') {
    if (!can(m.member, 'verif')) return denied(m);
    if (!verifyRolesOf(gc).length) return m.reply(info('Set the verification role first in `+panel` (Tools page).'));
    await m.channel.send(msg(card({
      title: gc.verify.title, body: gc.verify.message, image: gc.verify.image,
      rows: [row(btn('vf:go', gc.verify.label || 'Verify', ButtonStyle.Primary))], footer: false
    })));
    return m.delete().catch(() => {});
  }

  if (cmd === 'bienvenue') {
    if (!can(m.member, 'verif')) return denied(m);
    return m.channel.send(styled(welcomeText(m.member), gc.style, `${m.member}`));
  }

  if (cmd === 'avatar') {
    const u = m.mentions.users.first() || m.author;
    return m.reply(msg(card({ title: `${u.username}'s avatar`, body: `[Open full size](${u.displayAvatarURL({ size: 1024 })})`, image: u.displayAvatarURL({ size: 1024 }) })));
  }

  if (cmd === 'userinfo') {
    const mem = m.mentions.members.first() || m.member;
    return m.reply(info([
      `## ${mem.user.tag}`,
      `**ID** : ${mem.id}`,
      `**Account created** : <t:${Math.floor(mem.user.createdTimestamp / 1000)}:R>`,
      `**Joined** : <t:${Math.floor(mem.joinedTimestamp / 1000)}:R>`,
      `**Roles**: ${mem.roles.cache.filter((r) => r.id !== m.guild.id).map((r) => `${r}`).join(' ') || '*none*'}`
    ].join('\n')));
  }

  if (cmd === 'serverinfo') {
    const o = m.guild;
    return m.reply(info([
      `## ${o.name}`,
      `**ID** : ${o.id}`,
      `**Owner** : <@${o.ownerId}>`,
      `**Members**: ${o.memberCount}`,
      `**Channels**: ${o.channels.cache.size}  |  **Roles** : ${o.roles.cache.size}`,
      `**Created**: <t:${Math.floor(o.createdTimestamp / 1000)}:R>`
    ].join('\n')));
  }

  if (cmd === 'ping') return m.reply(info(`Pong : **${m.client.ws.ping} ms**`));
}

async function handle(i) {
  if (await keys.handle(i)) return true;
  if (await rolepanel.handle(i)) return true;
  if (await avis.handle(i)) return true;
  if (await dmbtn.handle(i)) return true;
  if (await giveaway.handle(i)) return true;
  if (i.isButton() && i.customId === 'vf:go') {
    const gc = g(i.guild.id);
    const roles = verifyRolesOf(gc).filter((r) => i.guild.roles.cache.has(r));
    if (!roles.length) { await i.reply({ content: 'Verification is not configured: no role is set.', flags: EPH }); return true; }
    const add = roles.filter((r) => !i.member.roles.cache.has(r));
    const rem = (gc.verifyRemove || []).filter((r) => i.member.roles.cache.has(r));
    let ok = true;
    try { if (add.length) await i.member.roles.add(add); if (rem.length) await i.member.roles.remove(rem); } catch { ok = false; }
    if (ok) log(i.guild, `**Vérification** : ${i.user} (${roles.length} rôle${roles.length > 1 ? 's' : ''})`, 'members');
    await i.reply({ content: ok ? (add.length || rem.length ? `You are verified: ${roles.map((r) => `<@&${r}>`).join(' ')}` : 'You are already verified.') : 'Unable to give you the role (is my role too low?).', flags: EPH });
    return true;
  }
  return false;
}

// Salon piège : toute personne qui écrit dedans est bannie, messages des 7 derniers jours supprimés
async function trap(m) {
  const gc = g(m.guild.id);
  if (!gc.trap || !gc.trap.channel || m.channel.id !== gc.trap.channel) return false;
  const mem = m.member || await m.guild.members.fetch(m.author.id).catch(() => null);
  if (mem && (isOwner(m.guild, m.author.id) || mem.permissions.has('Administrator') || mem.permissions.has('BanMembers') || mem.permissions.has('ManageGuild'))) return false;
  try {
    await m.guild.members.ban(m.author.id, { deleteMessageSeconds: 7 * 24 * 3600, reason: 'Trap channel (+israel)' });
    log(m.guild, `**Salon piège** : ${m.author} (${m.author.id}) banni, messages des 7 derniers jours supprimés`, 'mod');
  } catch {
    m.delete().catch(() => {});
  }
  return true;
}

module.exports = { run, handle, welcomeText, noteDelete, trap };

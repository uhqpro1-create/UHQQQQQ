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
const reasonOf = (args) => args.replace(/<@!?\d+>|\d{17,20}/, '').trim() || 'No reason';

function targetError(m, t) {
  const gc = g(m.guild.id);
  if (!t) return 'Member not found.';
  if (t.id === m.author.id) return 'You cannot target yourself.';
  if (isOwner(m.guild, t.id)) return 'This person is an owner.';
  if (t.roles.cache.some((r) => gc.protectedRoles.includes(r.id))) return 'This member has a protected role.';
  if (t.roles.highest.position >= m.guild.members.me.roles.highest.position) return 'My role is too low to act on this member.';
  if (!isOwner(m.guild, m.author.id) && t.roles.highest.position >= m.member.roles.highest.position) return 'This member is above you.';
  return null;
}

async function durationPanel(m, kind, target, reason) {
  const label = kind === 'ban' ? 'Ban' : 'Mute';
  const buttons = [
    btn(`md:${kind}:${target.id}:${m.author.id}:10`, '10 minutes', ButtonStyle.Primary),
    btn(`md:${kind}:${target.id}:${m.author.id}:30`, '30 minutes', ButtonStyle.Primary)
  ];
  if (kind === 'ban') buttons.push(btn(`md:${kind}:${target.id}:${m.author.id}:0`, 'Permanent', ButtonStyle.Danger));
  buttons.push(btn(`md:cancel:${target.id}:${m.author.id}:0`, 'Cancel'));
  const s = await m.reply(msg(card({ title: label, body: `Target: ${target}\nReason: ${reason}\nChoose the duration. *(this panel disappears in 10 s)*`, rows: [row(...buttons)] })));
  pending.set(s.id, reason);
  del(s, 10000);
  setTimeout(() => pending.delete(s.id), 11000);
}

function scheduleUnban(guildId, userId, ms, client) {
  setTimeout(async () => {
    const guild = client.guilds.cache.get(guildId);
    if (guild) await guild.members.unban(userId, 'Temporary ban ended').catch(() => {});
    db.tempbans = db.tempbans.filter((b) => !(b.guild === guildId && b.user === userId));
    save();
  }, Math.max(0, ms));
}

function restoreTempbans(client) {
  for (const b of db.tempbans) scheduleUnban(b.guild, b.user, b.until - Date.now(), client);
}

const HELP = [
  ['ban @member [reason]', 'ban', 'Ban (10 min, 30 min or permanent)'],
  ['unban <id>', 'ban', 'Unban'],
  ['mute @member [reason]', 'mute', 'Mute (10 or 30 min)'],
  ['unmute @member', 'mute', 'Remove a mute'],
  ['clear <1-100>', 'clear', 'Delete messages'],
  ['kick @member [reason]', 'kick', 'Kick a member'],
  ['warn @member [reason]', 'warn', 'Warn a member (3 warnings = 1 h mute)'],
  ['warns [@member]', 'warn', 'List warnings'],
  ['clearwarns @member', 'warn', 'Clear warnings'],
  ['vkick @member', 'vkick', 'Disconnect a member from voice'],
  ['rank @member @role', 'rank', 'Give / remove an allowed role'],
  ['dmall [speed] [mention] [@role] <message>', 'dmall', 'DM the whole server (speed = fast)'],
  ['re', 're', 'Reset the channel'],
  ['ticket', 'ticket', 'Send the ticket panel'],
  ['buy', 'buy', 'Send a Buy button that opens a ticket'],
  ['msg <text> (+ image)', 'msg', 'Repost your message (style set in +panel)'],
  ['lock / unlock [#channel]', 'lock', 'Lock / unlock a channel (text or voice)'],
  ['slowmode <seconds>', 'slowmode', 'Slowmode'],
  ['giveaway <duration> <winners> <prize>', 'giveaway', 'Start a giveaway (join with a button)'],
  ['reroll <message id>', 'giveaway', 'Pick a new winner'],
  ['rolepanel', 'rolepanel', 'Send the role panel (buttons or menu)'],
  ['avis', 'avis', 'Send the review panel'],
  ['dmbtn', 'dmbtn', 'Send the DM panel (button that DMs an embed to whoever clicks it)'],
  ['israel [#channel] / israel off', 'israel', 'Trap channel: anyone who writes there is banned and their last 7 days of messages are deleted'],
  ['staff', 'staff', 'Send the staff panel: start private conversations with users through the bot (buttons)'],
  ['snipe', 'snipe', 'Last deleted message in the channel'],
  ['statut <text> / stream <text> [link]', 'bot', 'Change the bot status (bot owner)'],
  ['keyP', 'keys', 'Send the public key panel (Validate / View my key)'],
  ['keyA', 'keys', 'Key admin panel (create, assign, remove)'],
  ['verif', 'verif', 'Send the verification message (button)'],
  ['bienvenue', 'verif', 'Preview the welcome message'],
  ['attente', null, 'List of waiting tickets (staff)'],
  ['level [@member]', null, 'Your level and XP'],
  ['top', null, 'Level leaderboard'],
  ['avatar [@member]', null, 'Show an avatar'],
  ['userinfo [@member]', null, 'Member info'],
  ['serverinfo', null, 'Server info'],
  ['ping', null, 'Bot latency']
];

async function run(m, cmd, args) {
  const gc = g(m.guild.id);

  if (cmd === 'help') {
    const lines = HELP.filter((h) => !h[1] || (h[1] === 'keys' ? isKeyAdmin(m.member) : h[1] === 'bot' ? isGlobalOwner(m.author.id) : can(m.member, h[1]))).map((h) => `\`+${h[0]}\` : ${h[2]}`);
    if (isOwner(m.guild, m.author.id)) lines.unshift('`+panel` : configuration panel (owners)');
    lines.push('`+emojis` : list the server emojis (to copy into your messages)');
    return m.reply(info(`## Commands\n${lines.join('\n')}`));
  }

  if (cmd === 'emojis') {
    const list = m.guild.emojis.cache.map((e) => `${e.animated ? '<a:' : '<:'}${e.name}:${e.id}>`);
    if (!list.length) return reply(m, 'No emoji on this server.');
    return m.reply(info('Copy the raw form into your messages (welcome, tickets...):\n```\n' + list.join('\n').slice(0, 3500) + '\n```'));
  }

  if (cmd === 'panel') {
    if (!isOwner(m.guild, m.author.id)) return reply(m, 'Owners only.', 5000);
    const panel = require('./panel');
    return m.reply(panel.view(m.guild, 0, m.author.id));
  }

  if (cmd === 'buy') {
    if (!can(m.member, 'buy')) return reply(m, 'You cannot use this command.', 5000);
    await tickets.sendBuyPanel(m.channel);
    return m.delete().catch(() => {});
  }
  if (cmd === 'ticket') {
    if (!can(m.member, 'ticket')) return reply(m, 'You cannot use this command.', 5000);
    await tickets.sendPanel(m.channel);
    return m.delete().catch(() => {});
  }

  if (cmd === 're') {
    if (!can(m.member, 're')) return reply(m, 'You cannot use this command.', 5000);
    const old = m.channel;
    const clone = await old.clone({ reason: `Reset by ${m.author.tag}` });
    await clone.setPosition(old.position).catch(() => {});
    await old.delete();
    const s = await clone.send(info('Channel reset.'));
    del(s, 5000);
    return log(m.guild, `**Reset** du salon #${clone.name} par ${m.author}`);
  }

  if (cmd === 'clear') {
    if (!can(m.member, 'clear')) return reply(m, 'You cannot use this command.', 5000);
    const n = parseInt(args, 10);
    if (!n || n < 1 || n > 100) return reply(m, 'Usage: `+clear <1-100>`', 5000);
    await m.delete().catch(() => {});
    const done = await m.channel.bulkDelete(n, true).catch(() => null);
    const s = await m.channel.send(info(`${done ? done.size : 0} message(s) deleted.`));
    del(s, 4000);
    return log(m.guild, `**Clear** : ${done ? done.size : 0} message(s) dans ${m.channel} par ${m.author}`);
  }

  if (cmd === 'mute' || cmd === 'ban') {
    if (!can(m.member, cmd)) return reply(m, 'You cannot use this command.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    return durationPanel(m, cmd, t, reasonOf(args));
  }

  if (cmd === 'unmute') {
    if (!can(m.member, 'mute')) return reply(m, 'You cannot use this command.', 5000);
    const t = await getMember(m, args);
    if (!t) return reply(m, 'Member not found.', 5000);
    await t.timeout(null).catch(() => {});
    log(m.guild, `**Unmute** : ${t} par ${m.author}`);
    return reply(m, `${t} is no longer muted.`, 6000);
  }

  if (cmd === 'unban') {
    if (!can(m.member, 'ban')) return reply(m, 'You cannot use this command.', 5000);
    const id = (args.match(/\d{17,20}/) || [])[0];
    if (!id) return reply(m, 'Usage: `+unban <id>`', 5000);
    const ok = await m.guild.members.unban(id).then(() => true).catch(() => false);
    if (ok) log(m.guild, `**Unban** : <@${id}> par ${m.author}`);
    return reply(m, ok ? `<@${id}> has been unbanned.` : 'Unable to unban this ID.', 6000);
  }

  if (cmd === 'rank') {
    if (!can(m.member, 'rank')) return reply(m, 'You cannot use this command.', 5000);
    const t = m.mentions.members.first();
    const role = m.mentions.roles.first();
    if (!t || !role) return reply(m, 'Usage: `+rank @member @role`', 5000);
    const owner = isOwner(m.guild, m.author.id);
    if (!owner && !gc.rankRoles.includes(role.id)) return reply(m, 'This role is not in the assignable roles list.', 6000);
    if (role.position >= m.guild.members.me.roles.highest.position) return reply(m, 'My role is too low to manage this role.', 6000);
    if (!owner && role.position >= m.member.roles.highest.position) return reply(m, 'This role is above you.', 6000);
    const has = t.roles.cache.has(role.id);
    await (has ? t.roles.remove(role) : t.roles.add(role)).catch(() => {});
    log(m.guild, `**Rank** : ${role} ${has ? 'retiré à' : 'donné à'} ${t} par ${m.author}`);
    return reply(m, `${role} ${has ? 'removed from' : 'given to'} ${t}.`, 6000);
  }

  if (cmd === 'dmall') {
    if (!can(m.member, 'dmall')) return reply(m, 'You cannot use this command.', 5000);
    let text = args.trim(), speed = false, withMention = false;
    for (;;) {
      const mt = text.match(/^(speed|mention|ping)\b\s*/i);
      if (!mt) break;
      if (/^speed/i.test(mt[0])) speed = true; else withMention = true;
      text = text.slice(mt[0].length);
    }
    const role = m.mentions.roles.first();
    if (role) text = text.replace(new RegExp(`<@&${role.id}>`, 'g'), '').trim();
    if (!text) return reply(m, 'Usage: `+dmall [speed] [mention] [@role] <message>`', 8000);
    if (busyDm.has(m.guild.id)) return reply(m, 'A broadcast is already running.', 5000);
    busyDm.add(m.guild.id);
    try {
      let members = (await m.guild.members.fetch()).filter((x) => !x.user.bot);
      if (role) members = members.filter((x) => x.roles.cache.has(role.id));
      const all = [...members.values()];
      const status = await m.reply(info(`Sending ${speed ? 'fast ' : ''}to ${all.length} member(s)...`));
      let ok = 0, ko = 0;
      const send = (mem) => mem.send(styled(withMention ? `${mem}\n${text}` : text, gc.style)).then(() => ok++).catch(() => ko++);
      if (speed) {
        for (let k = 0; k < all.length; k += 10) { await Promise.all(all.slice(k, k + 10).map(send)); await sleep(400); }
      } else {
        for (const mem of all) { await send(mem); await sleep(1200); }
      }
      log(m.guild, `**DM all**${speed ? ' (speed)' : ''} par ${m.author} : ${ok} envoyé(s), ${ko} échec(s)`);
      await status.edit(info(`Done: **${ok}** sent, **${ko}** failed.`)).catch(() => {});
    } finally { busyDm.delete(m.guild.id); }
    return;
  }

  if (cmd === 'kick') {
    if (!can(m.member, 'kick')) return reply(m, 'You cannot use this command.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    const reason = reasonOf(args);
    const ok = await t.kick(`${reason} (by ${m.author.tag})`).then(() => true).catch(() => false);
    if (ok) log(m.guild, `**Kick** : ${t.user.tag} par ${m.author}\nMotif : ${reason}`);
    return reply(m, ok ? `${t.user.tag} has been kicked.` : 'Unable to kick this member.', 6000);
  }

  if (cmd === 'warn') {
    if (!can(m.member, 'warn')) return reply(m, 'You cannot use this command.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    const reason = reasonOf(args);
    const list = ((db.warns[m.guild.id] ||= {})[t.id] ||= []);
    list.push({ reason, by: m.author.id, at: Date.now() });
    save();
    t.send(info(`You received a warning on **${m.guild.name}**: ${reason}`)).catch(() => {});
    log(m.guild, `**Warn** : ${t} par ${m.author} (${list.length} au total)\nMotif : ${reason}`);
    let extra = '';
    if (list.length >= 3) { await t.timeout(60 * 60 * 1000, '3 warnings').catch(() => {}); extra = ' (3 warnings: 1 h mute)'; }
    return reply(m, `${t} now has **${list.length}** warning(s)${extra}.`, 8000);
  }

  if (cmd === 'warns') {
    if (!can(m.member, 'warn')) return reply(m, 'You cannot use this command.', 5000);
    const t = m.mentions.members.first() || m.member;
    const list = (db.warns[m.guild.id] || {})[t.id] || [];
    if (!list.length) return reply(m, `${t} has no warnings.`);
    return m.reply(info(`## Warnings for ${t.user.username}\n` + list.map((w, k) => `**${k + 1}.** ${w.reason} (by <@${w.by}>, <t:${Math.floor(w.at / 1000)}:R>)`).join('\n')));
  }

  if (cmd === 'clearwarns') {
    if (!can(m.member, 'warn')) return reply(m, 'You cannot use this command.', 5000);
    const t = m.mentions.members.first();
    if (!t) return reply(m, 'Usage: `+clearwarns @member`', 5000);
    if (db.warns[m.guild.id]) delete db.warns[m.guild.id][t.id];
    save();
    log(m.guild, `**Warns effacés** : ${t} par ${m.author}`);
    return reply(m, `Warnings for ${t} cleared.`, 6000);
  }

  if (cmd === 'vkick') {
    if (!can(m.member, 'vkick')) return reply(m, 'You cannot use this command.', 5000);
    const t = await getMember(m, args);
    const err = targetError(m, t);
    if (err) return reply(m, err, 6000);
    if (!t.voice.channel) return reply(m, 'This member is not in a voice channel.', 5000);
    await t.voice.disconnect().catch(() => {});
    log(m.guild, `**Vkick** : ${t} déconnecté du vocal par ${m.author}`);
    return reply(m, `${t} has been disconnected from voice.`, 6000);
  }

  return extras.run(m, cmd, args);
}

async function handle(i) {
  if (!i.customId.startsWith('md:')) return false;
  const [, kind, tid, mid, mins] = i.customId.split(':');
  if (i.user.id !== mid) { await i.reply({ content: 'This panel is not for you.', flags: EPH }); return true; }
  if (kind === 'cancel') { await i.message.delete().catch(() => {}); return true; }

  await i.deferUpdate();
  const reason = pending.get(i.message.id) || 'No reason';
  pending.delete(i.message.id);
  const minutes = parseInt(mins, 10);
  const t = await i.guild.members.fetch(tid).catch(() => null);
  await i.message.delete().catch(() => {});
  let text;
  if (!t) text = 'Member not found.';
  else if (kind === 'mute') {
    const ok = await t.timeout(minutes * 60000, reason).then(() => true).catch(() => false);
    text = ok ? `${t} is muted for **${minutes} min**.` : 'Unable to mute this member.';
    if (ok) log(i.guild, `**Mute** ${minutes} min : ${t} par ${i.user}\nMotif : ${reason}`);
  } else {
    const ok = await i.guild.members.ban(tid, { reason: `${reason} (by ${i.user.tag})` }).then(() => true).catch(() => false);
    text = ok ? `${t.user.tag} is banned${minutes ? ` for **${minutes} min**` : ' permanently'}.` : 'Unable to ban this member.';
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

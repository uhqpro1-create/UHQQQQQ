const { ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { db, g, save } = require('./db');
const { card, msg, row, btn, modal, EPH } = require('./ui');
const { isOwner } = require('./perms');

// Le bot reste connecté dans le vocal choisi par les admins (page « Vocaux perso » du panel)
let vv = null;
try { vv = require('@discordjs/voice'); } catch { console.warn('Module @discordjs/voice absent : le bot ne pourra pas rester en vocal (npm install).'); }
const retry = new Map();

async function stay(guild) {
  if (!vv) return false;
  const gc = g(guild.id);
  const cur = vv.getVoiceConnection(guild.id);
  clearTimeout(retry.get(guild.id));
  if (!gc.vocal.stay) { if (cur) cur.destroy(); return true; }
  const ch = guild.channels.cache.get(gc.vocal.stay);
  if (!ch || !ch.joinable) return false;
  if (cur && cur.joinConfig.channelId === ch.id && cur.state.status !== vv.VoiceConnectionStatus.Destroyed) return true;
  if (cur) cur.destroy();
  const conn = vv.joinVoiceChannel({ channelId: ch.id, guildId: guild.id, adapterCreator: guild.voiceAdapterCreator, selfDeaf: true, selfMute: true });
  conn.on('error', (e) => console.error('Voice error :', e.message));
  conn.on(vv.VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        vv.entersState(conn, vv.VoiceConnectionStatus.Signalling, 5000),
        vv.entersState(conn, vv.VoiceConnectionStatus.Connecting, 5000)
      ]);
    } catch {
      if (conn.state.status !== vv.VoiceConnectionStatus.Destroyed) conn.destroy();
      if (g(guild.id).vocal.stay) retry.set(guild.id, setTimeout(() => stay(guild).catch(() => {}), 5000));
    }
  });
  return vv.entersState(conn, vv.VoiceConnectionStatus.Ready, 20000).then(() => true).catch(() => {
    if (conn.state.status !== vv.VoiceConnectionStatus.Destroyed) conn.destroy();
    retry.set(guild.id, setTimeout(() => stay(guild).catch(() => {}), 30000));
    return false;
  });
}

const controlCard = () => msg(card({
  title: 'Your voice channel', body: 'These buttons are for the channel creator only.', footer: false,
  rows: [row(btn('vc:lock', 'Lock'), btn('vc:unlock', 'Unlock'), btn('vc:rename', 'Rename'), btn('vc:limit', 'User limit'))]
}));

async function onVoice(oldS, newS) {
  const guild = newS.guild || oldS.guild;
  const gc = g(guild.id);
  const member = newS.member;

  if (member && !member.user.bot && gc.vocal.channel && newS.channelId === gc.vocal.channel && oldS.channelId !== newS.channelId) {
    const parent = gc.vocal.category && guild.channels.cache.has(gc.vocal.category) ? gc.vocal.category : (newS.channel?.parentId || null);
    const ch = await guild.channels.create({
      name: gc.vocal.name.replace(/{user}/g, member.displayName).slice(0, 100), type: ChannelType.GuildVoice, parent,
      permissionOverwrites: [{ id: member.id, allow: [P.ViewChannel, P.Connect, P.Speak, P.MoveMembers, P.MuteMembers] }]
    }).catch(() => null);
    if (ch) {
      db.vc[ch.id] = { guild: guild.id, owner: member.id };
      save();
      await member.voice.setChannel(ch).catch(() => {});
      await ch.send(controlCard()).catch(() => {});
    }
  }

  const left = oldS.channelId;
  if (left && left !== newS.channelId && db.vc[left]) {
    const ch = guild.channels.cache.get(left);
    if (ch && ch.members.size === 0) { delete db.vc[left]; save(); await ch.delete().catch(() => {}); }
  }
}

async function restore(client) {
  for (const id of Object.keys(db.vc)) {
    const ch = client.channels.cache.get(id);
    if (!ch) { delete db.vc[id]; continue; }
    if (ch.members && ch.members.size === 0) { delete db.vc[id]; await ch.delete().catch(() => {}); }
  }
  save();
  for (const guild of client.guilds.cache.values()) await stay(guild).catch(() => {});
}

async function handle(i) {
  const id = i.customId;
  if (!id.startsWith('vc:')) return false;
  if (!i.guild) return true;
  const entry = db.vc[i.channel?.id];
  if (!entry) { await i.reply({ content: 'This is not a custom voice channel.', flags: EPH }); return true; }
  if (i.user.id !== entry.owner && !isOwner(i.guild, i.user.id)) { await i.reply({ content: 'Channel creator only.', flags: EPH }); return true; }

  if (id === 'vc:lock' || id === 'vc:unlock') {
    await i.channel.permissionOverwrites.edit(i.guild.id, { Connect: id === 'vc:lock' ? false : null }).catch(() => {});
    await i.reply({ content: id === 'vc:lock' ? 'Voice channel locked.' : 'Voice channel unlocked.', flags: EPH });
  } else if (id === 'vc:rename') {
    await i.showModal(modal('vc:rename_modal', 'Rename the voice channel', [{ id: 'name', label: 'New name', required: true, max: 90 }]));
  } else if (id === 'vc:limit') {
    await i.showModal(modal('vc:limit_modal', 'User limit', [{ id: 'n', label: 'User limit (0 = unlimited, max 99)', required: true, max: 2 }]));
  } else if (id === 'vc:rename_modal') {
    await i.channel.setName(i.fields.getTextInputValue('name')).catch(() => {});
    await i.reply({ content: 'Voice channel renamed.', flags: EPH });
  } else if (id === 'vc:limit_modal') {
    const n = Math.min(99, Math.max(0, parseInt(i.fields.getTextInputValue('n'), 10) || 0));
    await i.channel.setUserLimit(n).catch(() => {});
    await i.reply({ content: n ? `Limit: ${n} users.` : 'Limit removed.', flags: EPH });
  }
  return true;
}

module.exports = { onVoice, restore, handle, stay };

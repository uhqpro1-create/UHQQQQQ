const { g } = require('./db');
const { isOwner } = require('./perms');
const { info, del } = require('./ui');
const { log } = require('./logs');
const { parse, MAX_MUTE } = require('./dur');

const muteMs = (v) => Math.min(parse(v) || 0, MAX_MUTE);

const hist = new Map();

async function check(msg) {
  const gc = g(msg.guild.id);
  const p = gc.protect;
  if (!p.spam && !p.invites && !p.links && !p.mentions) return false;
  const m = msg.member;
  if (!m || isOwner(msg.guild, msg.author.id)) return false;
  if (m.roles.cache.some((r) => gc.protectedRoles.includes(r.id))) return false;

  let reason = null;
  if (p.invites && /(discord\.gg|discord(app)?\.com\/invite)\/\S+/i.test(msg.content)) reason = 'Invitation Discord';
  else if (p.links && /https?:\/\/\S+/i.test(msg.content)) reason = 'Lien';
  else if (p.mentions && msg.mentions.users.size + msg.mentions.roles.size >= gc.mod.mentionLimit) reason = 'Mentions en masse';
  else if (p.spam) {
    const key = `${msg.guild.id}:${msg.author.id}`;
    const now = Date.now();
    const arr = (hist.get(key) || []).filter((t) => now - t < gc.mod.spamSeconds * 1000);
    arr.push(now);
    hist.set(key, arr);
    if (arr.length >= gc.mod.spamCount) { reason = 'Spam'; hist.delete(key); }
  }
  if (!reason) return false;

  await msg.delete().catch(() => {});
  if (reason === 'Spam' || reason === 'Mentions en masse') await m.timeout(muteMs(gc.mod.spamMute) || null, reason).catch(() => {});
  const w = await msg.channel.send(info(`${msg.author}, message supprimé : **${reason}**.`)).catch(() => null);
  if (w) del(w, 5000);
  log(msg.guild, `**Protection** : ${msg.author} (${msg.author.id}), motif : **${reason}**`, 'protect');
  return true;
}

const joins = new Map();
const raidUntil = new Map();
async function onJoin(member) {
  const gc = g(member.guild.id);
  if (!gc.protect.raid || member.user.bot) return;
  const gid = member.guild.id, now = Date.now();
  const arr = (joins.get(gid) || []).filter((x) => now - x.t < gc.mod.raidSeconds * 1000);
  arr.push({ t: now, m: member });
  joins.set(gid, arr);
  if (arr.length >= gc.mod.raidCount && !(raidUntil.get(gid) > now)) {
    raidUntil.set(gid, now + 5 * 60000);
    log(member.guild, `**Anti-raid** : arrivées en masse détectées, mode actif 5 minutes (les nouveaux sont mute ${gc.mod.raidMute}).`, 'protect');
    for (const x of arr) await x.m.timeout(muteMs(gc.mod.raidMute) || null, 'Anti-raid').catch(() => {});
    return;
  }
  if (raidUntil.get(gid) > now) {
    await member.timeout(muteMs(gc.mod.raidMute) || null, 'Anti-raid').catch(() => {});
    log(member.guild, `**Anti-raid** : ${member} mute ${gc.mod.raidMute} à l'arrivée.`, 'protect');
  }
}

module.exports = { check, onJoin };

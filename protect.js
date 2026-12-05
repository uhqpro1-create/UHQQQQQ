const { g } = require('./db');
const { isOwner } = require('./perms');
const { info, del } = require('./ui');
const { log } = require('./logs');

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
  else if (p.mentions && msg.mentions.users.size + msg.mentions.roles.size >= 5) reason = 'Mentions en masse';
  else if (p.spam) {
    const key = `${msg.guild.id}:${msg.author.id}`;
    const now = Date.now();
    const arr = (hist.get(key) || []).filter((t) => now - t < 5000);
    arr.push(now);
    hist.set(key, arr);
    if (arr.length >= 6) { reason = 'Spam'; hist.delete(key); }
  }
  if (!reason) return false;

  await msg.delete().catch(() => {});
  if (reason === 'Spam' || reason === 'Mentions en masse') await m.timeout(5 * 60 * 1000, reason).catch(() => {});
  const w = await msg.channel.send(info(`${msg.author}, message supprimé : **${reason}**.`)).catch(() => null);
  if (w) del(w, 5000);
  log(msg.guild, `**Protection** : ${msg.author} (${msg.author.id}), motif : **${reason}**`, 'protect');
  return true;
}

module.exports = { check };

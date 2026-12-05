const { db, g, save } = require('./db');
const { card, msg, info, styled } = require('./ui');

const cd = new Map();
const need = (l) => 5 * l * l + 50 * l + 100;
function levelOf(xp) {
  let l = 0, rem = xp;
  while (rem >= need(l)) { rem -= need(l); l++; }
  return { level: l, into: rem, next: need(l) };
}

async function onMessage(m) {
  const gc = g(m.guild.id);
  if (!gc.xp.on) return;
  const key = `${m.guild.id}:${m.author.id}`, now = Date.now();
  if (now - (cd.get(key) || 0) < gc.xp.cooldown * 1000) return;
  cd.set(key, now);
  const gx = (db.xp[m.guild.id] ||= {});
  const u = (gx[m.author.id] ||= { xp: 0 });
  const before = levelOf(u.xp).level;
  u.xp += Math.max(1, Math.round(gc.xp.rate * (0.8 + Math.random() * 0.4)));
  const after = levelOf(u.xp).level;
  save();
  if (after <= before) return;

  if (m.member) {
    for (const [lvl, roleId] of Object.entries(gc.xp.rewards)) {
      if (after >= Number(lvl) && m.guild.roles.cache.has(roleId) && !m.member.roles.cache.has(roleId)) {
        await m.member.roles.add(roleId).catch(() => {});
      }
    }
  }
  const ch = (gc.xp.channel && m.guild.channels.cache.get(gc.xp.channel)) || m.channel;
  const text = gc.xp.message.replace(/{user}/g, `${m.author}`).replace(/{level}/g, after);
  ch.send(styled(text, gc.style, `${m.author}`)).catch(() => {});
}

const bar = (a, b) => { const n = Math.round((a / b) * 10); return '▰'.repeat(n) + '▱'.repeat(10 - n); };
const sorted = (gid) => Object.entries(db.xp[gid] || {}).sort((x, y) => y[1].xp - x[1].xp);

async function run(m, cmd) {
  const gc = g(m.guild.id);
  if (!gc.xp.on) return m.reply(info('Le système de niveaux est désactivé (voir `+panel`, page Niveaux).'));
  if (cmd === 'top' || cmd === 'leaderboard') {
    const top = sorted(m.guild.id).slice(0, 10);
    if (!top.length) return m.reply(info('Personne n\'a encore d\'XP.'));
    return m.reply(info('## Classement\n' + top.map(([id, u], k) => `**${k + 1}.** <@${id}> : niveau **${levelOf(u.xp).level}** (${u.xp} XP)`).join('\n')));
  }
  const u = m.mentions.users.first() || m.author;
  const data = (db.xp[m.guild.id] || {})[u.id] || { xp: 0 };
  const l = levelOf(data.xp);
  const pos = sorted(m.guild.id).findIndex(([id]) => id === u.id) + 1;
  return m.reply(msg(card({
    title: `Niveau de ${u.username}`,
    body: `**Niveau** : ${l.level}\n**XP** : ${l.into} / ${l.next}\n${bar(l.into, l.next)}\n**Classement** : ${pos ? `#${pos}` : '*aucun*'}  |  **XP total** : ${data.xp}`
  })));
}

module.exports = { onMessage, run, levelOf };

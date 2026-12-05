const { db, g, save } = require('./db');
const { log } = require('./logs');
const { isOwner } = require('./perms');

async function inEnemy(client, J, userId) {
  for (const gid of J.guilds) {
    const eg = client.guilds.cache.get(gid);
    if (!eg) continue;
    if (eg.members.cache.has(userId)) return true;
    if (await eg.members.fetch(userId).catch(() => null)) return true;
  }
  return false;
}

async function jailMember(guild, mem) {
  const J = g(guild.id).jail;
  const role = guild.roles.cache.get(J.role);
  if (!role || mem.user.bot || isOwner(guild, mem.id) || mem.roles.cache.has(role.id)) return;
  const ok = await mem.roles.add(role, 'Jail : présent sur un serveur ennemi').then(() => true).catch(() => false);
  if (!ok) return;
  const list = (db.jailed[guild.id] ||= []);
  if (!list.includes(mem.id)) list.push(mem.id);
  save();
  log(guild, `**Jail** : ${mem} est présent sur un serveur ennemi, rôle ${role} donné.`, 'jail');
}

async function release(guild, id) {
  const J = g(guild.id).jail;
  const list = (db.jailed[guild.id] ||= []);
  const k = list.indexOf(id);
  if (k === -1) return;
  list.splice(k, 1);
  save();
  const mem = guild.members.cache.get(id) || (await guild.members.fetch(id).catch(() => null));
  if (mem && J.role) await mem.roles.remove(J.role, 'Jail : a quitté le serveur ennemi').catch(() => {});
  log(guild, `**Jail** : <@${id}> a quitté les serveurs ennemis, rôle retiré.`, 'jail');
}

async function scanGuild(client, guild) {
  const J = g(guild.id).jail;
  if (!J.on || !J.role || !J.guilds.length || !guild.roles.cache.has(J.role)) return;
  const enemy = new Set();
  for (const gid of J.guilds) {
    const eg = client.guilds.cache.get(gid);
    const ms = eg && (await eg.members.fetch().catch(() => null));
    if (ms) for (const id of ms.keys()) enemy.add(id);
  }
  const mine = await guild.members.fetch().catch(() => null);
  if (!mine) return;
  for (const mem of mine.values()) {
    if (enemy.has(mem.id)) await jailMember(guild, mem);
  }
  if (J.auto) {
    for (const id of [...(db.jailed[guild.id] || [])]) if (!enemy.has(id)) await release(guild, id);
  }
}

async function scanAll(client) { for (const guild of client.guilds.cache.values()) await scanGuild(client, guild).catch(() => {}); }

async function onJoin(client, member) {
  for (const guild of client.guilds.cache.values()) {
    const J = g(guild.id).jail;
    if (!J.on || !J.role) continue;
    if (guild.id === member.guild.id) {
      if (await inEnemy(client, J, member.id)) await jailMember(guild, member);
    } else if (J.guilds.includes(member.guild.id)) {
      const mem = guild.members.cache.get(member.id) || (await guild.members.fetch(member.id).catch(() => null));
      if (mem) await jailMember(guild, mem);
    }
  }
}

async function onLeave(client, member) {
  for (const guild of client.guilds.cache.values()) {
    const J = g(guild.id).jail;
    if (!J.on || !J.auto || !J.guilds.includes(member.guild.id)) continue;
    if (!(await inEnemy(client, J, member.id))) await release(guild, member.id);
  }
}

function start(client) {
  scanAll(client);
  setInterval(() => scanAll(client), 5 * 60 * 1000);
}

module.exports = { scanGuild, onJoin, onLeave, start };

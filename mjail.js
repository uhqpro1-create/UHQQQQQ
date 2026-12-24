// Jail manuel : +jail / +unjail. Le membre perd ses rôles et ne voit plus aucun salon.
const { PermissionFlagsBits: P } = require('discord.js');
const { db, g, save } = require('./db');
const { log } = require('./logs');
const { isOwner } = require('./perms');

const list = (gid) => ((db.mjail ||= {})[gid] ||= {});
const HIDE = { ViewChannel: false, Connect: false };

async function getRole(guild) {
  const gc = g(guild.id);
  let role = gc.jail.manualRole && guild.roles.cache.get(gc.jail.manualRole);
  if (!role) {
    role = await guild.roles.create({ name: 'Jail', permissions: [], reason: 'Rôle du +jail' });
    gc.jail.manualRole = role.id;
    save();
  }
  return role;
}

async function apply(mem) {
  const d = list(mem.guild.id)[mem.id];
  const role = await getRole(mem.guild);
  const removable = mem.roles.cache.filter((r) => r.id !== mem.guild.id && r.id !== role.id && !r.managed && r.editable);
  if (removable.size) {
    d.roles = [...new Set([...d.roles, ...removable.keys()])];
    await mem.roles.remove(removable, 'Jail');
  }
  if (!mem.roles.cache.has(role.id)) await mem.roles.add(role, 'Jail');
  const fresh = await mem.fetch(true);
  for (const ch of mem.guild.channels.cache.values()) {
    if (!ch.permissionOverwrites) continue;
    if (!ch.permissionOverwrites.cache.has(role.id)) await ch.permissionOverwrites.edit(role, HIDE).catch(() => {});
    // un accès donné par un autre rôle ou à la personne : on le bloque sur elle
    if (ch.permissionsFor(fresh)?.has(P.ViewChannel)) {
      const old = ch.permissionOverwrites.cache.get(mem.id);
      if (!(ch.id in d.chans)) d.chans[ch.id] = old?.allow.has(P.ViewChannel) ? true : old?.deny.has(P.ViewChannel) ? false : null;
      await ch.permissionOverwrites.edit(mem.id, { ViewChannel: false }).catch(() => {});
    }
  }
  save();
}

const busy = new Set();
async function jail(guild, id, by, reason) {
  if (isOwner(guild, id) || id === guild.client.user.id) return 'Impossible de jail un owner ou le bot.';
  if (list(guild.id)[id]) return 'Cette personne est déjà en jail.';
  const mem = await guild.members.fetch(id).catch(() => null);
  if (mem?.permissions.has(P.Administrator)) return 'Un administrateur voit toujours tout : retire-lui ses droits admin avant.';
  if (mem && !mem.manageable) return 'Mon rôle est trop bas pour ce membre.';
  list(guild.id)[id] = { by, reason, at: Date.now(), roles: [], chans: {} };
  save();
  if (mem) {
    busy.add(id);
    try { await apply(mem); } catch (e) { return `Jail incomplet (${e.message}). Vérifie mes permissions puis fais +unjail.`; } finally { busy.delete(id); }
  }
  log(guild, `**Jail** : <@${id}> (${id}) par ${by}\nMotif : ${reason}`, 'jail');
  return mem ? `<@${id}> est en jail.` : `<@${id}> n’est pas sur le serveur : jail appliqué à son arrivée.`;
}

async function unjail(guild, id, by) {
  const d = list(guild.id)[id];
  if (!d) return 'Cette personne n’est pas en jail.';
  delete list(guild.id)[id];
  save();
  for (const [cid, prev] of Object.entries(d.chans)) {
    const ch = guild.channels.cache.get(cid);
    if (ch) await ch.permissionOverwrites.edit(id, { ViewChannel: prev }).catch(() => {});
  }
  const mem = await guild.members.fetch(id).catch(() => null);
  if (mem) {
    const role = g(guild.id).jail.manualRole;
    if (role) await mem.roles.remove(role).catch(() => {});
    const back = d.roles.filter((r) => guild.roles.cache.get(r)?.editable);
    if (back.length) await mem.roles.add(back).catch(() => {});
  }
  log(guild, `**Unjail** : <@${id}> (${id}) par ${by}`, 'jail');
  return `<@${id}> est libéré.`;
}

async function enforce(mem) {
  const d = list(mem.guild.id)[mem.id];
  if (!d) return false;
  const role = g(mem.guild.id).jail.manualRole;
  const dirty = !mem.roles.cache.has(role) || mem.roles.cache.some((r) => r.id !== mem.guild.id && r.id !== role && !r.managed && r.editable);
  if (dirty && !busy.has(mem.id)) { busy.add(mem.id); try { await apply(mem); } finally { busy.delete(mem.id); } }
  return true;
}

async function onChannel(ch) {
  const role = ch.guild && g(ch.guild.id).jail.manualRole;
  if (role && ch.permissionOverwrites) await ch.permissionOverwrites.edit(role, HIDE);
}

module.exports = { jail, unjail, enforce, onChannel, list };

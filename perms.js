const { PermissionFlagsBits: P } = require('discord.js');
const config = require('./config.json');
const { g } = require('./db');

// Permission Discord utilisée par défaut quand aucun rôle n'est réglé dans le panel
const CMDS = {
  ban: P.BanMembers, mute: P.ModerateMembers, clear: P.ManageMessages,
  rank: P.ManageRoles, dmall: P.Administrator, re: P.ManageChannels, ticket: P.ManageGuild, buy: P.ManageGuild,
  msg: P.ManageMessages, lock: P.ManageChannels, slowmode: P.ManageChannels, giveaway: P.ManageGuild, verif: P.ManageGuild,
  kick: P.KickMembers, warn: P.ModerateMembers, vkick: P.MoveMembers, snipe: P.ManageMessages,
  rolepanel: P.ManageRoles, avis: P.ManageGuild, dmbtn: P.ManageGuild, israel: P.BanMembers, staff: P.ManageMessages, staffcfg: P.ManageGuild
};

const ENV_OWNERS = (process.env.OWNERS || '').split(',').map((x) => x.trim()).filter(Boolean);
const isGlobalOwner = (id) => (config.owners || []).includes(id) || ENV_OWNERS.includes(id);
const isOwner = (guild, id) => isGlobalOwner(id) || guild.ownerId === id || g(guild.id).owners.includes(id);

function can(member, cmd) {
  if (isOwner(member.guild, member.id)) return true;
  const roles = g(member.guild.id).perms[cmd] || [];
  if (roles.length) return member.roles.cache.some((r) => roles.includes(r.id));
  return member.permissions.has(CMDS[cmd]);
}

function isKeyAdmin(member) {
  if (isOwner(member.guild, member.id)) return true;
  const r = g(member.guild.id).keys.adminRoles;
  return member.roles.cache.some((x) => r.includes(x.id));
}

module.exports = { CMDS, isOwner, isGlobalOwner, can, isKeyAdmin };

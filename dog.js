// +dog / +undog : pseudo d'affichage sur le serveur, verrouillé tant que la personne n'est pas undog
const { db, g, save } = require('./db');
const { isOwner } = require('./perms');

const list = (guildId) => ((db.dogs ||= {})[guildId] ||= {});
const get = (guildId, userId) => list(guildId)[userId] || null;

const canDog = (member) => isOwner(member.guild, member.id) || member.roles.cache.some((r) => g(member.guild.id).dogRoles.includes(r.id));

// « Pseudo (🐶 de PseudoDuMaître) », 32 caractères maximum (limite Discord)
function dogNick(target, by) {
  const cut = (s, n) => [...s].reduce((out, c) => (out.length + c.length <= n ? out + c : out), '').trim();
  const end = ` (🐶 de ${cut(by, 15)})`;
  return cut(target, 32 - end.length) + end;
}

// Remet le pseudo du dog si quelqu'un l'a changé
async function enforce(member) {
  const d = get(member.guild.id, member.id);
  if (d && member.nickname !== d.nick) await member.setNickname(d.nick, 'Dog : pseudo verrouillé').catch(() => {});
}

// Au démarrage : recharge les membres dog (nécessaire pour détecter leurs changements de pseudo)
async function restore(client) {
  for (const guild of client.guilds.cache.values()) {
    for (const id of Object.keys(list(guild.id))) {
      const m = await guild.members.fetch(id).catch(() => null);
      if (m) await enforce(m);
    }
  }
}

module.exports = { list, get, save, canDog, dogNick, enforce, restore };

// Suivi des invitations : qui a invité qui (à partir de l'installation de ce fichier)
const { db, save } = require('./db');
const { log } = require('./logs');

const cache = new Map(); // serveur -> Map(code -> {uses, inviter, max})
const snap = (v) => ({ uses: v.uses || 0, inviter: v.inviterId || null, max: v.maxUses || 0 });
const joins = (gid) => ((db.joins ||= {})[gid] ||= []);

async function load(guild) {
  const all = await guild.invites.fetch().catch(() => null);
  if (all) cache.set(guild.id, new Map(all.map((v) => [v.code, snap(v)])));
  return all;
}
async function start(client) { for (const guild of client.guilds.cache.values()) await load(guild); }
function onCreate(v) { cache.get(v.guild?.id)?.set(v.code, snap(v)); }

async function onJoin(member) {
  const before = new Map(cache.get(member.guild.id) || []);
  const known = cache.has(member.guild.id);
  const now = await load(member.guild);
  let code = null, inviter = null;
  if (now && known) {
    const used = [...now.values()].filter((v) => (v.uses || 0) > (before.get(v.code)?.uses || 0));
    // invitation à usage limité : elle disparaît une fois épuisée
    const gone = [...before].filter(([c, v]) => !now.has(c) && v.max && v.uses === v.max - 1);
    if (used.length === 1) { code = used[0].code; inviter = used[0].inviterId; }
    else if (!used.length && gone.length === 1) { code = gone[0][0]; inviter = gone[0][1].inviter; }
  }
  joins(member.guild.id).push({ id: member.id, tag: member.user.tag, inviter, code, at: Date.now(), left: null });
  save();
  log(member.guild, `**Invitation** : ${member.user.tag} (${member.id}) ${inviter ? `invité par <@${inviter}> (code ${code})` : '(invitant inconnu)'}`, 'members');
}
function onLeave(member) {
  const j = [...joins(member.guild.id)].reverse().find((x) => x.id === member.id && !x.left);
  if (j) { j.left = Date.now(); save(); }
}
module.exports = { start, onCreate, onJoin, onLeave, joins };

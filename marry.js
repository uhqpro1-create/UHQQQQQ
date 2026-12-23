// +marry / +divorce / +couple
const path = require('path');
const { EmbedBuilder, ButtonStyle } = require('discord.js');
const { db, g, save } = require('./db');
const { row, btn, info, del, color, EPH } = require('./ui');
const { isSafe } = require('./rolepanel');
const { log } = require('./logs');

const list = (guildId) => ((db.marriages ||= {})[guildId] ||= {});
const embed = (text) => new EmbedBuilder().setColor(color).setDescription(text);
const short = async (m, text) => del(await m.reply(info(text)), 6000);
const busy = (guildId, a, b) => (list(guildId)[a] ? a : list(guildId)[b] ? b : null);

// Rôle des mariés (réglé dans le panel), jamais un rôle avec des permissions de modération
const marryRole = (guild) => {
  const r = guild.roles.cache.get(g(guild.id).marryRole);
  return r && isSafe(r) ? r : null;
};

async function run(m, cmd) {
  const t = m.mentions.members.first();
  const gid = m.guild.id;

  if (cmd === 'couple') {
    const who = t || m.member;
    const c = list(gid)[who.id];
    return m.reply({ embeds: [embed(c ? `💞 <@${who.id}> est marié(e) avec <@${c.partner}> depuis <t:${Math.floor(c.at / 1000)}:R>` : `<@${who.id}> n’est pas marié(e).`)], allowedMentions: { parse: [] } });
  }

  if (cmd === 'marry') {
    if (!t || t.id === m.author.id || t.user.bot) return short(m, 'Utilisation : `+marry @personne`');
    const taken = busy(gid, m.author.id, t.id);
    if (taken) return short(m, `<@${taken}> est déjà marié(e).`);
    return m.reply({
      content: `${t}`,
      embeds: [embed(`💍 ${m.author} demande ${t} en mariage !`)],
      components: [row(btn(`mr:ok:${m.author.id}:${t.id}`, 'Accepter', ButtonStyle.Success), btn(`mr:no:${m.author.id}:${t.id}`, 'Refuser', ButtonStyle.Danger))],
      allowedMentions: { users: [t.id] }
    });
  }

  // divorce
  const mine = list(gid)[m.author.id];
  if (!mine) return short(m, 'Tu n’es pas marié(e).');
  const ids = [m.author.id, mine.partner];
  for (const id of ids) delete list(gid)[id];
  save();
  if (mine.role) {
    for (const id of ids) {
      const mem = await m.guild.members.fetch(id).catch(() => null);
      if (mem) await mem.roles.remove(mine.role, 'Divorce').catch(() => {});
    }
  }
  log(m.guild, `**Divorce** : <@${ids[0]}> et <@${ids[1]}>`);
  return m.reply({ embeds: [embed(`💔 <@${ids[0]}> et <@${ids[1]}> ont divorcé.`)], allowedMentions: { parse: [] } });
}

async function handle(i) {
  if (!i.customId.startsWith('mr:')) return false;
  const [, answer, from, to] = i.customId.split(':');
  if (i.user.id !== to) { await i.reply({ content: 'Cette demande n’est pas pour toi.', flags: EPH }); return true; }
  if (answer === 'no') {
    await i.update({ content: '', embeds: [embed(`💔 <@${to}> a refusé d’épouser <@${from}>.`)], components: [] });
    return true;
  }
  const gid = i.guild.id;
  if (busy(gid, from, to)) {
    await i.update({ content: '', embeds: [embed('Impossible : l’un de vous deux est déjà marié.')], components: [] });
    return true;
  }
  const role = marryRole(i.guild);
  const at = Date.now();
  list(gid)[from] = { partner: to, at, role: role?.id || null };
  list(gid)[to] = { partner: from, at, role: role?.id || null };
  save();
  await i.deferUpdate();
  if (role) {
    for (const id of [from, to]) {
      const mem = await i.guild.members.fetch(id).catch(() => null);
      if (mem) await mem.roles.add(role, 'Mariage').catch(() => {});
    }
  }
  log(i.guild, `**Mariage** : <@${from}> et <@${to}>`);
  await i.editReply({
    content: '',
    embeds: [embed(`💍 <@${from}> et <@${to}> sont maintenant mariés !`).setImage('attachment://marry.gif')],
    files: [{ attachment: path.join(__dirname, 'marry.gif'), name: 'marry.gif' }],
    components: []
  });
  return true;
}

// Redonne le rôle si une personne mariée revient sur le serveur
async function onJoin(member) {
  const c = list(member.guild.id)[member.id];
  if (c?.role) await member.roles.add(c.role, 'Mariage').catch(() => {});
}

module.exports = { run, handle, onJoin };

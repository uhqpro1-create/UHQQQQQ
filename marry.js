// +couple / +rupture puis +marry / +divorce : il faut être en couple pour se marier
// (married !== false : les mariages enregistrés avant n'ont pas ce champ)
const path = require('path');
const { EmbedBuilder, ButtonStyle } = require('discord.js');
const { db, g, save } = require('./db');
const { row, btn, info, del, color, EPH } = require('./ui');
const { isSafe } = require('./rolepanel');
const { log } = require('./logs');
const { related } = require('./family');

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

  const mine = list(gid)[m.author.id];
  const married = (c) => !!c && c.married !== false;
  const ask = (text, ok, no) => m.reply({
    content: `${t}`,
    embeds: [embed(text)],
    components: [row(btn(`mr:${ok}:${m.author.id}:${t.id}`, 'Accepter', ButtonStyle.Success), btn(`mr:${no}:${m.author.id}:${t.id}`, 'Refuser', ButtonStyle.Danger))],
    allowedMentions: { users: [t.id] }
  });
  const show = (id) => {
    const c = list(gid)[id];
    return m.reply({ embeds: [embed(c ? `💞 <@${id}> est ${married(c) ? 'marié(e)' : 'en couple'} avec <@${c.partner}> depuis <t:${Math.floor(c.at / 1000)}:R>` : `<@${id}> est célibataire.`)], allowedMentions: { parse: [] } });
  };

  if (cmd === 'couple') {
    if (!t || t.id === m.author.id) return show(m.author.id);
    if (t.user.bot) return short(m, 'Tu ne peux pas être en couple avec un bot.');
    if (list(gid)[t.id]) return show(t.id);
    if (mine) return short(m, 'Tu es déjà en couple.');
    if (related(gid, m.author.id, t.id)) return short(m, 'Impossible : vous êtes de la même famille.');
    return ask(`💕 ${m.author} demande à ${t} d’être en couple !`, 'cok', 'cno');
  }

  if (cmd === 'marry') {
    if (!t || t.id === m.author.id || t.user.bot) return short(m, 'Utilisation : `+marry @personne`');
    if (!mine || mine.partner !== t.id) return short(m, 'Il faut d’abord être en couple avec cette personne : `+couple @personne`');
    if (married(mine)) return short(m, 'Vous êtes déjà mariés.');
    return ask(`💍 ${m.author} demande ${t} en mariage !`, 'ok', 'no');
  }

  // rupture (couple) ou divorce (mariage)
  if (!mine) return short(m, 'Tu es célibataire.');
  if (cmd === 'rupture' && married(mine)) return short(m, 'Vous êtes mariés : utilise `+divorce`.');
  if (cmd === 'divorce' && !married(mine)) return short(m, 'Vous n’êtes pas mariés : utilise `+rupture`.');
  const ids = [m.author.id, mine.partner];
  for (const id of ids) delete list(gid)[id];
  save();
  if (mine.role) {
    for (const id of ids) {
      const mem = await m.guild.members.fetch(id).catch(() => null);
      if (mem) await mem.roles.remove(mine.role, 'Divorce').catch(() => {});
    }
  }
  const verb = cmd === 'divorce' ? 'ont divorcé' : 'se sont séparés';
  log(m.guild, `**${cmd === 'divorce' ? 'Divorce' : 'Rupture'}** : <@${ids[0]}> et <@${ids[1]}>`);
  return m.reply({ embeds: [embed(`💔 <@${ids[0]}> et <@${ids[1]}> ${verb}.`)], allowedMentions: { parse: [] } });
}

async function handle(i) {
  if (!i.customId.startsWith('mr:')) return false;
  const [, answer, from, to] = i.customId.split(':');
  if (i.user.id !== to) { await i.reply({ content: 'Cette demande n’est pas pour toi.', flags: EPH }); return true; }
  if (answer === 'cno') {
    await i.update({ content: '', embeds: [embed(`💔 <@${to}> a refusé d’être en couple avec <@${from}>.`)], components: [] });
    return true;
  }
  if (answer === 'cok') {
    if (busy(i.guild.id, from, to) || related(i.guild.id, from, to)) {
      await i.update({ content: '', embeds: [embed('Impossible : déjà en couple ou de la même famille.')], components: [] });
      return true;
    }
    const at = Date.now();
    list(i.guild.id)[from] = { partner: to, at, married: false };
    list(i.guild.id)[to] = { partner: from, at, married: false };
    save();
    await i.update({ content: '', embeds: [embed(`💕 <@${from}> et <@${to}> sont maintenant en couple !`)], components: [] });
    return true;
  }
  if (answer === 'no') {
    await i.update({ content: '', embeds: [embed(`💔 <@${to}> a refusé d’épouser <@${from}>.`)], components: [] });
    return true;
  }
  const gid = i.guild.id;
  const cur = list(gid)[from];
  if (!cur || cur.partner !== to || cur.married !== false) {
    await i.update({ content: '', embeds: [embed('Impossible : vous n’êtes plus en couple, ou déjà mariés.')], components: [] });
    return true;
  }
  const role = marryRole(i.guild);
  const at = Date.now();
  list(gid)[from] = { partner: to, at, married: true, role: role?.id || null };
  list(gid)[to] = { partner: from, at, married: true, role: role?.id || null };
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

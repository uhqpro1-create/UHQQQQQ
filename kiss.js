// +kiss @personne : demande avec Accepter / Refuser, puis un GIF au hasard
const path = require('path');
const { EmbedBuilder, ButtonStyle } = require('discord.js');
const { row, btn, info, del, color, EPH } = require('./ui');

const GIFS = ['kiss1.gif', 'kiss2.gif'];
const embed = (text) => new EmbedBuilder().setColor(color).setDescription(text);

async function run(m, args) {
  const t = m.mentions.members.first();
  if (!t || t.id === m.author.id || t.user.bot) {
    const s = await m.reply(info('Utilisation : `+kiss @personne`'));
    return del(s, 5000);
  }
  return m.reply({
    content: `${t}`,
    embeds: [embed(`${m.author} veut faire un bisou à ${t} 💋`)],
    components: [row(btn(`ks:ok:${m.author.id}:${t.id}`, 'Accepter', ButtonStyle.Success), btn(`ks:no:${m.author.id}:${t.id}`, 'Refuser', ButtonStyle.Danger))],
    allowedMentions: { users: [t.id] }
  });
}

async function handle(i) {
  if (!i.customId.startsWith('ks:')) return false;
  const [, answer, from, to] = i.customId.split(':');
  if (i.user.id !== to) { await i.reply({ content: 'Cette demande n’est pas pour toi.', flags: EPH }); return true; }
  if (answer === 'no') {
    await i.update({ content: '', embeds: [embed(`<@${to}> a refusé le bisou de <@${from}> 💔`)], components: [] });
    return true;
  }
  await i.deferUpdate();
  const gif = GIFS[Math.floor(Math.random() * GIFS.length)];
  await i.editReply({
    content: '',
    embeds: [embed(`<@${from}> et <@${to}> se font un bisou 💋`).setImage(`attachment://${gif}`)],
    files: [{ attachment: path.join(__dirname, gif), name: gif }],
    components: []
  });
  return true;
}

module.exports = { run, handle };

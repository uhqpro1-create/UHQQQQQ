const { ButtonStyle, EmbedBuilder } = require('discord.js');
const { g } = require('./db');
const { card, msg, row, btn, color, footer, EPH } = require('./ui');

function view(guild) {
  const d = g(guild.id).dmbtn;
  return msg(card({
    title: d.title, body: d.message, image: d.image,
    rows: [row(btn('db:open', d.label || 'Recevoir le message', ButtonStyle.Primary))]
  }));
}
const sendPanel = (channel) => channel.send(view(channel.guild));

async function handle(i) {
  if (!i.isButton() || i.customId !== 'db:open' || !i.guild) return false;
  const d = g(i.guild.id).dmbtn;
  const text = (d.embedMessage || '').replace(/{user}/g, i.user.username).replace(/{server}/g, i.guild.name);
  const embed = new EmbedBuilder().setColor(color).setDescription(text.slice(0, 4000) || '\u200b');
  if (footer) embed.setFooter({ text: footer });
  if (d.embedTitle) embed.setTitle(d.embedTitle.slice(0, 256));
  if (d.embedImage) embed.setImage(d.embedImage);
  const ok = await i.user.send({ embeds: [embed] }).then(() => true).catch(() => false);
  await i.reply({ content: ok ? 'Regarde tes MP !' : 'Je n’ai pas pu t’envoyer de MP (vérifie tes paramètres de confidentialité).', flags: EPH });
  return true;
}

module.exports = { view, sendPanel, handle };

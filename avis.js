const { ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { g, save } = require('./db');
const { card, msg, row, btn, modal, EPH } = require('./ui');

const stars = (n) => '★'.repeat(n) + '☆'.repeat(5 - n);
const last = new Map();

function view(guild) {
  const a = g(guild.id).avis;
  const avg = a.count ? `\n\nAverage rating: **${(a.sum / a.count).toFixed(1)}/5** from ${a.count} review(s)` : '';
  return msg(card({ title: a.title, body: a.message + avg, image: a.image, rows: [row(btn('av:open', 'Leave a review', ButtonStyle.Primary))] }));
}
const sendPanel = (channel) => channel.send(view(channel.guild));

async function handle(i) {
  const id = i.customId;
  if (!id.startsWith('av:') || !i.guild) return false;
  const a = g(i.guild.id).avis;

  if (id === 'av:open') {
    if (!a.channel || !i.guild.channels.cache.has(a.channel)) { await i.reply({ content: 'The reviews channel is not configured.', flags: EPH }); return true; }
    const s = new StringSelectMenuBuilder().setCustomId('av:stars').setPlaceholder('Your rating')
      .addOptions([5, 4, 3, 2, 1].map((n) => ({ label: `${stars(n)}  (${n}/5)`, value: String(n) })));
    await i.reply({ content: 'Choose your rating:', components: [row(s)], flags: EPH });
    return true;
  }
  if (id === 'av:stars') {
    await i.showModal(modal(`av:modal:${i.values[0]}`, 'Your review', [{ id: 'text', label: 'Your comment', long: true, required: true, max: 800 }]));
    return true;
  }
  if (id.startsWith('av:modal:')) {
    const n = Math.min(5, Math.max(1, parseInt(id.split(':')[2], 10) || 5));
    const key = `${i.guild.id}:${i.user.id}`;
    if (Date.now() - (last.get(key) || 0) < 5 * 60 * 1000) { await i.reply({ content: 'Please wait a few minutes before leaving another review.', flags: EPH }); return true; }
    const ch = i.guild.channels.cache.get(a.channel);
    if (!ch) { await i.reply({ content: 'The reviews channel is not configured.', flags: EPH }); return true; }
    const text = i.fields.getTextInputValue('text');
    const ok = await ch.send(msg(card({ title: `Review by ${i.user.username}`, body: `${stars(n)}  **${n}/5**\n\n${text}\n\n<@${i.user.id}>` }))).then(() => true).catch(() => false);
    if (!ok) { await i.reply({ content: 'Unable to publish the review (channel permissions?).', flags: EPH }); return true; }
    last.set(key, Date.now());
    a.count++; a.sum += n; save();
    await i.reply({ content: 'Thanks, your review has been published.', flags: EPH });
    return true;
  }
  return false;
}

module.exports = { view, sendPanel, handle };

const { ButtonStyle } = require('discord.js');
const { db, save } = require('./db');
const { card, msg, info, row, btn, EPH } = require('./ui');
const { can } = require('./perms');

const UNITS = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
const parseDur = (s) => { const x = /^(\d+)(s|m|h|d)$/i.exec(s || ''); return x ? parseInt(x[1], 10) * UNITS[x[2].toLowerCase()] : 0; };

function view(gw) {
  const ts = Math.floor(gw.end / 1000);
  const body = gw.ended
    ? `Terminé.\nGagnant(s) : ${gw.winnersList?.length ? gw.winnersList.map((u) => `<@${u}>`).join(' ') : '*aucun*'}\nParticipants : **${gw.entries.length}**`
    : `Fin : <t:${ts}:R>\nGagnant(s) : **${gw.winners}**\nParticipants : **${gw.entries.length}**\nOrganisé par <@${gw.host}>`;
  return msg(card({
    title: `Giveaway : ${gw.prize}`, body,
    rows: [row(btn('gw:join', 'Participer', ButtonStyle.Primary).setDisabled(gw.ended))]
  }));
}

const pick = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);

async function finish(client, gw, reroll = false) {
  if (gw.ended && !reroll) return;
  gw.ended = true;
  gw.winnersList = pick(gw.entries, gw.winners);
  save();
  const ch = await client.channels.fetch(gw.channel).catch(() => null);
  if (!ch) return;
  const m = await ch.messages.fetch(gw.id).catch(() => null);
  if (m) await m.edit(view(gw)).catch(() => {});
  const text = gw.winnersList.length
    ? `Félicitations ${gw.winnersList.map((u) => `<@${u}>`).join(' ')}, vous gagnez **${gw.prize}** !`
    : `Personne n'a participé au giveaway **${gw.prize}**.`;
  await ch.send({ ...info(text), allowedMentions: { users: gw.winnersList } }).catch(() => {});
}

function schedule(client, gw) {
  if (gw.ended) return;
  const left = gw.end - Date.now();
  if (left > 2147000000) return setTimeout(() => schedule(client, gw), 2147000000);
  setTimeout(() => finish(client, gw), Math.max(0, left));
}

async function run(m, cmd, args) {
  if (cmd === 'giveaway') {
    if (!can(m.member, 'giveaway')) return m.reply(info('Tu ne peux pas utiliser cette commande.'));
    const [d, w, ...rest] = args.trim().split(/\s+/);
    const dur = parseDur(d), winners = parseInt(w, 10), prize = rest.join(' ');
    if (!dur || !winners || winners < 1 || !prize) return m.reply(info('Utilisation : `+giveaway <durée> <gagnants> <lot>`\nExemple : `+giveaway 10m 1 Nitro` (s, m, h, d)'));
    const gw = { id: null, channel: m.channel.id, guild: m.guild.id, end: Date.now() + dur, winners, prize: prize.slice(0, 200), host: m.author.id, entries: [], ended: false };
    const sent = await m.channel.send(view(gw));
    gw.id = sent.id;
    db.giveaways.push(gw);
    save();
    schedule(m.client, gw);
    return m.delete().catch(() => {});
  }
  if (cmd === 'reroll') {
    if (!can(m.member, 'giveaway')) return m.reply(info('Tu ne peux pas utiliser cette commande.'));
    const id = (args.match(/\d{17,20}/) || [])[0];
    const gw = db.giveaways.find((x) => x.id === id && x.guild === m.guild.id);
    if (!gw || !gw.ended) return m.reply(info('Giveaway terminé introuvable. Utilisation : `+reroll <id du message>`'));
    return finish(m.client, gw, true);
  }
}

async function handle(i) {
  if (i.customId !== 'gw:join') return false;
  const gw = db.giveaways.find((x) => x.id === i.message.id);
  if (!gw || gw.ended) { await i.reply({ content: 'Ce giveaway est terminé.', flags: EPH }); return true; }
  const has = gw.entries.includes(i.user.id);
  gw.entries = has ? gw.entries.filter((x) => x !== i.user.id) : [...gw.entries, i.user.id];
  save();
  await i.update(view(gw));
  await i.followUp({ content: has ? 'Participation retirée.' : 'Participation enregistrée.', flags: EPH });
  return true;
}

function restore(client) { for (const gw of db.giveaways) schedule(client, gw); }

module.exports = { run, handle, restore };

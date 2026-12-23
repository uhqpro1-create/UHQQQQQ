// +adopt / +famille
// db.adoptions[serveur][enfant] = { by, at }. Les parents = la personne qui a adopté + son époux/épouse actuel(le).
const { EmbedBuilder, ButtonStyle } = require('discord.js');
const { db, save } = require('./db');
const { row, btn, info, del, color, EPH } = require('./ui');
const { log } = require('./logs');

const MAX_KIDS = 10;
const kidsMap = (gid) => ((db.adoptions ||= {})[gid] ||= {});
const couple = (gid, id) => db.marriages?.[gid]?.[id] || null;
const spouse = (gid, id) => { const c = couple(gid, id); return c && c.married !== false ? c.partner : null; };

function parents(gid, id) {
  const a = kidsMap(gid)[id];
  if (!a) return [];
  return [...new Set([a.by, spouse(gid, a.by)])].filter((x) => x && x !== id);
}
const children = (gid, id) => Object.keys(kidsMap(gid)).filter((c) => parents(gid, c).includes(id));
const siblings = (gid, id) => [...new Set(parents(gid, id).flatMap((p) => children(gid, p)))].filter((x) => x !== id);

// Tous les ancêtres (walk = parents) ou descendants (walk = children)
function walkAll(gid, id, walk) {
  const seen = new Set(), todo = [id];
  while (todo.length) for (const x of walk(gid, todo.pop())) if (!seen.has(x)) { seen.add(x); todo.push(x); }
  return seen;
}
// Parent, enfant, grand-parent, petit-enfant, frère ou sœur
const related = (gid, a, b) => walkAll(gid, a, parents).has(b) || walkAll(gid, a, children).has(b) || siblings(gid, a).includes(b);

const embed = (text) => new EmbedBuilder().setColor(color).setDescription(text);
const short = async (m, text) => del(await m.reply(info(text)), 6000);

function adoptError(gid, from, to) {
  if (kidsMap(gid)[to]) return 'Cette personne a déjà été adoptée.';
  if (couple(gid, from)?.partner === to) return 'Tu ne peux pas adopter ton/ta partenaire.';
  if (related(gid, from, to)) return 'Vous êtes déjà de la même famille.';
  // le/la conjoint(e) devient aussi parent : il/elle ne doit pas être lié(e) à l'enfant
  const s = spouse(gid, from);
  if (s && (walkAll(gid, s, parents).has(to) || couple(gid, s)?.partner === to)) return 'Impossible avec votre famille actuelle.';
  if (Object.values(kidsMap(gid)).filter((x) => x.by === from).length >= MAX_KIDS) return `Maximum ${MAX_KIDS} enfants adoptés.`;
  return null;
}

function familyView(guild, id) {
  const gid = guild.id;
  const c = couple(gid, id);
  const par = parents(gid, id), kids = children(gid, id), sib = siblings(gid, id);
  const grand = [...new Set(par.flatMap((p) => parents(gid, p)))];
  const little = [...new Set(kids.flatMap((k) => children(gid, k)))];
  const names = (ids) => (ids.length ? ids.map((x) => `<@${x}>`).join('\n').slice(0, 1024) : '*—*');
  const e = embed(`Famille de <@${id}>`).setTitle('👪 Famille').addFields(
    { name: c && c.married === false ? '💕 En couple' : '💍 Marié(e)', value: c ? `<@${c.partner}>\ndepuis <t:${Math.floor(c.at / 1000)}:R>` : '*Célibataire*', inline: true },
    { name: '🧑‍🤝‍🧑 Parents', value: names(par), inline: true },
    { name: '👶 Enfants', value: names(kids), inline: true },
    { name: '🤝 Frères et sœurs', value: names(sib), inline: true },
    { name: '👴 Grands-parents', value: names(grand), inline: true },
    { name: '🍼 Petits-enfants', value: names(little), inline: true }
  );
  const avatar = guild.members.cache?.get(id)?.displayAvatarURL?.();
  if (avatar) e.setThumbnail(avatar);
  // bouton présent seulement s'il y a un enfant adopté qui peut s'en servir
  const usable = kidsMap(gid)[id] || kids.length;
  return { embeds: [e], components: usable ? [row(btn(`fm:un:${id}`, 'UNadopt', ButtonStyle.Danger))] : [], allowedMentions: { parse: [] } };
}

async function run(m, cmd) {
  const t = m.mentions.members.first();
  const gid = m.guild.id;
  if (cmd === 'famille') return m.reply(familyView(m.guild, (t || m.member).id));
  // adopt
  if (!t || t.id === m.author.id || t.user.bot) return short(m, 'Utilisation : `+adopt @personne`');
  const err = adoptError(gid, m.author.id, t.id);
  if (err) return short(m, err);
  return m.reply({
    content: `${t}`,
    embeds: [embed(`🍼 ${m.author} veut adopter ${t} !`)],
    components: [row(btn(`fm:ok:${m.author.id}:${t.id}`, 'Accepter', ButtonStyle.Success), btn(`fm:no:${m.author.id}:${t.id}`, 'Refuser', ButtonStyle.Danger))],
    allowedMentions: { users: [t.id] }
  });
}

async function handle(i) {
  if (!i.customId.startsWith('fm:')) return false;
  const [, action, a, b] = i.customId.split(':');
  const gid = i.guild.id, me = i.user.id;
  const refuse = (text) => i.reply({ content: text, flags: EPH });

  if (action === 'un') { // a = personne dont on regarde la famille
    if (!kidsMap(gid)[me] || (me !== a && !parents(gid, me).includes(a))) { await refuse('Seul un enfant adopté de cette famille peut utiliser ce bouton.'); return true; }
    const { by } = kidsMap(gid)[me];
    delete kidsMap(gid)[me];
    save();
    log(i.guild, `**Unadopt** : <@${me}> a quitté la famille de <@${by}>`);
    await i.update(familyView(i.guild, a));
    await i.followUp({ content: `Tu as quitté la famille de <@${by}>.`, flags: EPH });
    return true;
  }

  if (me !== b) { await refuse('Cette demande n’est pas pour toi.'); return true; }
  const done = (text) => i.update({ content: '', embeds: [embed(text)], components: [] });
  if (action === 'no') { await done(`💔 <@${b}> a refusé d’être adopté(e) par <@${a}>.`); return true; }
  const err = adoptError(gid, a, b);
  if (err) { await done(err); return true; }
  kidsMap(gid)[b] = { by: a, at: Date.now() };
  save();
  log(i.guild, `**Adoption** : <@${a}> a adopté <@${b}>`);
  await done(`👪 <@${a}> a adopté <@${b}> !`);
  return true;
}

module.exports = { run, handle, related };

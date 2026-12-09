const { ButtonStyle, StringSelectMenuBuilder, ChannelType, PermissionFlagsBits: P, AttachmentBuilder } = require('discord.js');
const { g } = require('./db');
const { card, msg, info, row, btn, modal, EPH } = require('./ui');
const { isOwner } = require('./perms');
const { log, logFile } = require('./logs');

// Rôle staff et catégorie : par type de ticket, sinon valeurs par défaut
const roleFor = (gc, label) => (gc.ticket.types[label] && gc.ticket.types[label].staffRole) || gc.ticket.staffRole || null;
const catFor = (gc, label) => (gc.ticket.types[label] && gc.ticket.types[label].category) || gc.ticket.category || null;

const isStaff = (member, gc, label) => {
  if (isOwner(member.guild, member.id) || member.permissions.has(P.ManageChannels)) return true;
  const roles = label ? [roleFor(gc, label)] : [gc.ticket.staffRole, ...Object.values(gc.ticket.types).map((x) => x.staffRole)];
  return roles.some((r) => r && member.roles.cache.has(r));
};

const optionsOf = (t) => {
  const o = (t.options || []).map((x) => String(x).trim()).filter(Boolean);
  return o.length ? o : ['Support'];
};
// État mémorisé tant que Discord n'a pas fini de modifier le salon (limite : 2 changements de nom / 10 min)
const override = new Map();
const parse = (ch) => {
  const [, uid, label, state, cardId] = (ch.topic || '').split(':');
  const st = override.get(ch.id) || state;
  return { uid, label: label || 'Support', state: st === 'wait' || st === 'prog' ? st : 'open', cardId: cardId || null };
};
const topicOf = (uid, label, state, cardId) => `ticket:${uid}:${label}:${state}${cardId ? ':' + cardId : ''}`;
const ticketChannels = (guild) => guild.channels.cache.filter((c) => c.type === ChannelType.GuildText && c.topic && c.topic.startsWith('ticket:'));
const waitingChannels = (guild) => ticketChannels(guild).filter((c) => parse(c).state === 'wait');
const progressChannels = (guild) => ticketChannels(guild).filter((c) => parse(c).state === 'prog');

function panelView(guild) {
  const t = g(guild.id).ticket;
  const opts = optionsOf(t);
  let r;
  if (t.mode === 'menu') {
    const s = new StringSelectMenuBuilder().setCustomId('tk:menu').setPlaceholder('Choisis le type de ticket');
    opts.slice(0, 25).forEach((o, idx) => s.addOptions({ label: o.slice(0, 100), value: String(idx) }));
    r = row(s);
  } else {
    r = row(...opts.slice(0, 5).map((o, idx) => btn(`tk:open:${idx}`, o.slice(0, 80), ButtonStyle.Secondary)));
  }
  return msg(card({ title: t.title, body: t.message, image: t.image, rows: [r] }));
}
const sendPanel = (channel) => channel.send(panelView(channel.guild));

const STATE_LABEL = { open: 'Ouvert', wait: 'En attente', prog: 'En cours' };
const ticketCard = (label, state, role) => msg(card({
  title: `Ticket : ${label}`,
  body: [
    `**Statut** : ${STATE_LABEL[state]}`,
    state === 'wait' ? 'Le staff revient vers toi dès que possible.'
      : state === 'prog' ? 'Le staff s\'occupe de ton ticket.'
      : `Explique ta demande, ${role ? `<@&${role}>` : 'le staff'} va te répondre.`
  ].join('\n'),
  rows: [row(btn('tk:close', 'Fermer', ButtonStyle.Danger), btn('tk:rename', 'Renommer'), btn('tk:wait', state === 'wait' ? 'Reprendre' : 'En attente'))]
}));

const notify = (ch, uid, text) => ch.send({ ...info(text), allowedMentions: { users: [uid] } }).catch(() => {});

// Change l'état du ticket : carte tout de suite, puis sujet + nom (attente- / encours-) en une seule modification
// sans bloquer (le ping de la personne ne doit jamais attendre la limite de Discord sur les noms de salons)
const prefixed = (name, state) => {
  const base = name.replace(/^(attente|encours)-/, '');
  return (state === 'wait' ? `attente-${base}` : state === 'prog' ? `encours-${base}` : base).slice(0, 100);
};
async function setState(ch, gc, p, state, interaction) {
  const c = ticketCard(p.label, state, roleFor(gc, p.label));
  override.set(ch.id, state);
  if (interaction) await interaction.update(c).catch(() => {});
  else if (p.cardId) { const m = await ch.messages.fetch(p.cardId).catch(() => null); if (m) await m.edit(c).catch(() => {}); }
  const edit = { topic: topicOf(p.uid, p.label, state, p.cardId) };
  const name = prefixed(ch.name, state);
  if (name !== ch.name) edit.name = name;
  ch.edit(edit).catch(() => {}).finally(() => { if (override.get(ch.id) === state) override.delete(ch.id); });
}

// Quand un staff écrit dans un ticket : il passe en cours, et si le ticket était en attente la personne est pingée
const busy = new Set();
const closing = new Set();
async function onMessage(m) {
  const ch = m.channel;
  if (!m.guild || !ch.topic || !ch.topic.startsWith('ticket:')) return;
  const p = parse(ch);
  if (m.author.id === p.uid || p.state === 'prog' || busy.has(ch.id)) return;
  const gc = g(m.guild.id);
  if (!m.member || !isStaff(m.member, gc, p.label)) return;
  busy.add(ch.id);
  try {
    if (p.state === 'wait') await notify(ch, p.uid, `<@${p.uid}> le staff a répondu, ton ticket est **en cours**.`);
    await setState(ch, gc, p, 'prog', null);
    log(m.guild, `**Ticket en cours** : ${ch} (${m.author} a répondu)`, 'tickets');
  } finally { busy.delete(ch.id); }
}

async function transcript(ch) {
  const out = [];
  let last;
  for (let n = 0; n < 5; n++) {
    const batch = await ch.messages.fetch({ limit: 100, before: last }).catch(() => null);
    if (!batch || !batch.size) break;
    out.push(...batch.values());
    last = batch.last().id;
  }
  return out.reverse().map((m) => {
    const files = m.attachments.size ? ' ' + [...m.attachments.values()].map((a) => a.url).join(' ') : '';
    const body = m.content || (m.components.length ? '[panel du bot]' : '');
    return `[${new Date(m.createdTimestamp).toISOString()}] ${m.author.tag}: ${body}${files}`;
  }).join('\n');
}

async function openTicket(i, idx) {
  const gc = g(i.guild.id);
  const t = gc.ticket;
  const opts = optionsOf(t);
  const label = (opts[idx] || opts[0]).replace(/:/g, '-');
  const existing = i.guild.channels.cache.find((c) => c.topic && c.topic.startsWith(`ticket:${i.user.id}:`));
  if (existing) return i.reply({ content: `Tu as déjà un ticket : ${existing}`, flags: EPH });
  await i.deferReply({ flags: EPH });

  const role = roleFor(gc, label);
  const staffRole = role && i.guild.roles.cache.has(role) ? role : null;
  const cat = catFor(gc, label);
  const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
  const overwrites = [
    { id: i.guild.id, deny: [P.ViewChannel] },
    { id: i.user.id, allow },
    { id: i.client.user.id, allow: [...allow, P.ManageChannels] }
  ];
  if (staffRole) overwrites.push({ id: staffRole, allow });
  const parent = cat && i.guild.channels.cache.has(cat) ? cat : (i.channel?.parentId || null);

  const ch = await i.guild.channels.create({
    name: `${label}-${i.user.username}`.toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 90) || `ticket-${i.user.id}`,
    type: ChannelType.GuildText, parent, topic: topicOf(i.user.id, label, 'open'),
    permissionOverwrites: overwrites
  });
  const ping = await ch.send({ content: `${i.user}${staffRole ? ` <@&${staffRole}>` : ''}`, allowedMentions: { users: [i.user.id], roles: staffRole ? [staffRole] : [] } }).catch(() => null);
  const cardMsg = await ch.send(ticketCard(label, 'open', staffRole));
  await ch.setTopic(topicOf(i.user.id, label, 'open', cardMsg.id)).catch(() => {});
  if (ping) setTimeout(() => ping.delete().catch(() => {}), 2000);
  log(i.guild, `**Ticket ouvert** : ${ch} par ${i.user} (${label})`, 'tickets');
  return i.editReply({ content: `Ticket créé : ${ch}` });
}

async function handle(i) {
  const id = i.customId;
  if (!id.startsWith('tk:')) return false;
  if (!i.guild) return true;
  const gc = g(i.guild.id);

  if (i.isButton() && id.startsWith('tk:open:')) { await openTicket(i, parseInt(id.split(':')[2], 10) || 0); return true; }
  if (i.isStringSelectMenu() && id === 'tk:menu') { await openTicket(i, parseInt(i.values[0], 10) || 0); return true; }

  if (!['tk:close', 'tk:rename', 'tk:wait', 'tk:rename_modal'].includes(id)) return false;
  const ch = i.channel;
  const p = parse(ch);
  const { uid, label } = p;
  if (!isStaff(i.member, gc, label)) { await i.reply({ content: 'Réservé au staff.', flags: EPH }); return true; }
  const role = roleFor(gc, label);

  if (id === 'tk:wait') {
    const next = p.state === 'wait' ? 'prog' : 'wait';
    await setState(ch, gc, p, next, i);
    await notify(ch, uid, next === 'wait'
      ? `Ticket mis en attente par ${i.user}. <@${uid}> merci de patienter.`
      : `Ticket repris en charge par ${i.user}. <@${uid}> ton ticket est **en cours**.`);
    log(i.guild, `**Ticket ${next === 'wait' ? 'en attente' : 'en cours'}** : ${ch} par ${i.user}`, 'tickets');
    return true;
  }
  if (id === 'tk:rename') {
    await i.showModal(modal('tk:rename_modal', 'Renommer le ticket', [{ id: 'name', label: 'Nouveau nom', required: true, max: 90 }]));
    return true;
  }
  if (id === 'tk:rename_modal') {
    const clean = i.fields.getTextInputValue('name').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/^(attente|encours)-/, '') || 'ticket';
    await i.reply({ content: 'Ticket renommé.', flags: EPH });
    ch.setName(prefixed(clean, p.state)).catch(() => {});
    return true;
  }
  if (id === 'tk:close') {
    if (closing.has(ch.id)) { await i.reply({ content: 'Fermeture déjà en cours.', flags: EPH }); return true; }
    closing.add(ch.id);
    await i.reply(info('Fermeture du ticket, transcript en cours...'));
    const text = await transcript(ch);
    const name = `transcript-${ch.name}.txt`;
    log(i.guild, `**Ticket fermé** : #${ch.name} (${label}) par ${i.user}, ouvert par <@${uid}>`, 'tickets');
    await logFile(i.guild, 'tickets', name, text);
    if (gc.ticket.dm) {
      const u = await i.client.users.fetch(uid).catch(() => null);
      if (u) await u.send({ content: `Transcript de ton ticket **${label}** sur ${i.guild.name}.`, files: [new AttachmentBuilder(Buffer.from(text || 'Aucun message.', 'utf8'), { name })] }).catch(() => {});
    }
    setTimeout(() => ch.delete().catch(() => {}), 3000);
    return true;
  }
  return false;
}

module.exports = { panelView, sendPanel, handle, onMessage, isStaff, waitingChannels, progressChannels, ticketChannels };

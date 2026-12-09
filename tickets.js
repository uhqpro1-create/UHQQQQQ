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
const parse = (ch) => { const [, uid, label, flag] = (ch.topic || '').split(':'); return { uid, label: label || 'Support', waiting: flag === 'wait' }; };
const ticketChannels = (guild) => guild.channels.cache.filter((c) => c.type === ChannelType.GuildText && c.topic && c.topic.startsWith('ticket:'));
const waitingChannels = (guild) => ticketChannels(guild).filter((c) => parse(c).waiting);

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

const ticketCard = (label, waiting, role) => msg(card({
  title: `Ticket : ${label}`,
  body: waiting ? '**En attente** : le staff revient vers toi dès que possible.' : `Explique ta demande, ${role ? `<@&${role}>` : 'le staff'} va te répondre.`,
  rows: [row(btn('tk:close', 'Fermer', ButtonStyle.Danger), btn('tk:rename', 'Renommer'), btn('tk:wait', waiting ? 'Reprendre' : 'En attente'))]
}));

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
    type: ChannelType.GuildText, parent, topic: `ticket:${i.user.id}:${label}`,
    permissionOverwrites: overwrites
  });
  const ping = await ch.send({ content: `${i.user}${staffRole ? ` <@&${staffRole}>` : ''}`, allowedMentions: { users: [i.user.id], roles: staffRole ? [staffRole] : [] } }).catch(() => null);
  await ch.send(ticketCard(label, false, staffRole));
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
  const { uid, label, waiting } = parse(ch);
  if (!isStaff(i.member, gc, label)) { await i.reply({ content: 'Réservé au staff.', flags: EPH }); return true; }
  const role = roleFor(gc, label);

  if (id === 'tk:wait') {
    const now = !waiting;
    await i.update(ticketCard(label, now, role));
    await ch.setTopic(`ticket:${uid}:${label}${now ? ':wait' : ''}`).catch(() => {});
    const base = ch.name.replace(/^attente-/, '');
    await ch.setName(now ? `attente-${base}`.slice(0, 100) : base).catch(() => {});
    await ch.send({
      ...info(now ? `Ticket mis en attente par ${i.user}. <@${uid}> merci de patienter.` : `Ticket repris en charge par ${i.user}.`),
      allowedMentions: { users: [uid] }
    }).catch(() => {});
    log(i.guild, `**Ticket ${now ? 'en attente' : 'repris'}** : ${ch} par ${i.user}`, 'tickets');
    return true;
  }
  if (id === 'tk:rename') {
    await i.showModal(modal('tk:rename_modal', 'Renommer le ticket', [{ id: 'name', label: 'Nouveau nom', required: true, max: 90 }]));
    return true;
  }
  if (id === 'tk:rename_modal') {
    await ch.setName(i.fields.getTextInputValue('name'));
    await i.reply({ content: 'Ticket renommé.', flags: EPH });
    return true;
  }
  if (id === 'tk:close') {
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

module.exports = { panelView, sendPanel, handle, isStaff, waitingChannels, ticketChannels };

// Conversations privées staff <-> utilisateur via le bot (messages privés relayés dans un salon)
const { ButtonStyle, AttachmentBuilder, EmbedBuilder, ChannelType, PermissionFlagsBits: P, UserSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder } = require('discord.js');
const { db, g, save } = require('./db');
const { card, msg, info, row, btn, modal, color, EPH } = require('./ui');
const { isOwner, can } = require('./perms');
const { log, logFile } = require('./logs');
const config = require('./config.json');
const PREFIX = config.prefix || '+';

const MAX_MSGS = 400;
const MAX_SIZE = 24 * 1024 * 1024;

const store = () => {
  if (!db.mm) db.mm = {};
  db.mm.convs = db.mm.convs || {};
  db.mm.last = db.mm.last || {};
  return db.mm;
};
const staffRoleOf = (gc) => gc.mm.staffRole || gc.ticket.staffRole || null;
const categoryOf = (guild, gc) => {
  const id = gc.mm.category || gc.ticket.category;
  return id && guild.channels.cache.get(id)?.type === ChannelType.GuildCategory ? id : null;
};
const isStaff = (member, gc) => {
  if (!member) return false;
  if (isOwner(member.guild, member.id) || member.permissions.has(P.Administrator) || member.permissions.has(P.ManageGuild)) return true;
  const r = staffRoleOf(gc);
  return !!(r && member.roles.cache.has(r));
};

// ---------- Pièces jointes ----------
const clean = (s) => String(s || 'file').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60) || 'file';
function prep(atts) {
  const files = [], links = [], names = [], urls = [];
  let image = null;
  [...atts.values()].slice(0, 10).forEach((a, idx) => {
    names.push(a.name || 'file');
    urls.push(a.url);
    if (a.size > MAX_SIZE) { links.push(a.url); return; }
    const name = `${idx}_${clean(a.name)}`;
    files.push(new AttachmentBuilder(a.url, { name }));
    if (!image && a.contentType && a.contentType.startsWith('image/') && !a.contentType.includes('svg')) image = name;
  });
  return { files, links, names, urls, image };
}

function relayEmbed({ name, icon, text, image, links, hasFiles }) {
  const e = new EmbedBuilder().setColor(color).setAuthor({ name: String(name).slice(0, 256), iconURL: icon || undefined });
  const desc = [text, ...links].filter(Boolean).join('\n') || (hasFiles && !image ? '*sent a file*' : '');
  if (desc) e.setDescription(desc.slice(0, 4000));
  if (image) e.setImage(`attachment://${image}`);
  return e;
}

// Côté personne en MP : jamais le nom du staff, seulement le serveur
const anon = (guild) => ({ name: guild ? `${guild.name} Staff` : 'Staff', icon: guild ? guild.iconURL() : null });

const viewRow = (uid) => row(btn(`mm:view:${uid}`, 'View full conversation', ButtonStyle.Secondary));

// Envoie un embed + fichiers ; si l'envoi avec fichiers échoue (trop lourd...), renvoie avec les liens
async function deliver(target, p, e) {
  const base = { allowedMentions: { parse: [] } };
  if (!p.noView) base.components = [viewRow(p.uid)];
  try {
    return await target.send({ ...base, embeds: [e], files: p.files });
  } catch (err) {
    if (!p.files.length) throw err;
    const e2 = relayEmbed({ ...p.embedArgs, image: null, links: [...p.embedArgs.links, ...p.urls] });
    return target.send({ ...base, embeds: [e2] });
  }
}

// ---------- Historique ----------
function rec(conv, from, author, text, files) {
  conv.msgs = conv.msgs || [];
  conv.msgs.push({ f: from, a: author, t: (text || '').slice(0, 1500), files: files || [], at: Date.now() });
  if (conv.msgs.length > MAX_MSGS) conv.msgs.splice(0, conv.msgs.length - MAX_MSGS);
}
function transcriptOf(conv, guildName) {
  const lines = (conv.msgs || []).map((x) => `[${new Date(x.at).toISOString()}] ${x.f === 'staff' ? '[STAFF]' : '[USER]'} ${x.a}: ${x.t}${x.files.length ? ` [files: ${x.files.join(', ')}]` : ''}`);
  return `Conversation with ${conv.tag} (${conv.user}) on ${guildName}\n\n${lines.join('\n') || 'No messages.'}`;
}

// ---------- Carte de contrôle ----------
const controlCard = (conv) => msg(card({
  title: `Conversation: ${conv.tag}`,
  body: [
    `**User**: <@${conv.user}> (${conv.user})`,
    `**Status**: ${conv.claimedBy ? `taken by <@${conv.claimedBy}>` : 'waiting for a staff member'}`,
    '',
    'Write in this channel to answer: your message is sent to the user in DM as an embed with your name (images and files included). Start a message with `//` to keep it internal.'
  ].join('\n'),
  rows: [row(
    btn(`mm:${conv.claimedBy ? 'release' : 'take'}:${conv.user}`, conv.claimedBy ? 'Release' : 'Take', conv.claimedBy ? ButtonStyle.Secondary : ButtonStyle.Success),
    btn(`mm:close:${conv.user}`, 'Close', ButtonStyle.Danger),
    btn(`mm:view:${conv.user}`, 'Full conversation', ButtonStyle.Secondary)
  )]
}));

async function refreshCard(client, conv) {
  const ch = await client.channels.fetch(conv.channel).catch(() => null);
  if (!ch || !conv.cardId) return;
  const m = await ch.messages.fetch(conv.cardId).catch(() => null);
  if (m) await m.edit(controlCard(conv)).catch(() => {});
}

const dm = (client, uid, text) => client.users.fetch(uid).then((u) => u.send({ embeds: [new EmbedBuilder().setColor(color).setDescription(text)] })).catch(() => {});

async function setClaim(client, conv, member) {
  conv.claimedBy = member ? member.id : null;
  save();
  if (member) dm(client, conv.user, 'A staff member is now handling your conversation.');
}

// ---------- Ouverture ----------
async function openConv(guild, user, by) {
  const gc = g(guild.id), S = store();
  const roleId = staffRoleOf(gc);
  const staffRole = roleId && guild.roles.cache.has(roleId) ? roleId : null;
  const allow = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks, P.AddReactions];
  const ow = [
    { id: guild.id, deny: [P.ViewChannel] },
    { id: guild.client.user.id, allow: [...allow, P.ManageChannels] }
  ];
  if (staffRole) ow.push({ id: staffRole, allow });
  if (by) ow.push({ id: by.id, allow });
  const ch = await guild.channels.create({
    name: `mp-${user.username}`.toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 90) || `mp-${user.id}`,
    type: ChannelType.GuildText, parent: categoryOf(guild, gc), topic: `mm:${user.id}`, permissionOverwrites: ow
  });
  const conv = { user: user.id, tag: user.username, guild: guild.id, channel: ch.id, claimedBy: by ? by.id : null, cardId: null, msgs: [], at: Date.now() };
  S.convs[user.id] = conv;
  S.last[user.id] = guild.id;
  const ping = staffRole && !by ? await ch.send({ content: `<@&${staffRole}>`, allowedMentions: { roles: [staffRole] } }).catch(() => null) : null;
  const c = await ch.send(controlCard(conv));
  conv.cardId = c.id;
  if (ping) setTimeout(() => ping.delete().catch(() => {}), 2000);
  save();
  log(guild, `**Conversation ouverte** : ${ch} avec ${user} (${user.id})${by ? ` par ${by}` : ' (message reçu en MP)'}`, 'tickets');
  return { conv, ch };
}

// ---------- Staff -> utilisateur ----------
async function relayToUser(client, conv, member, text, atts) {
  const user = await client.users.fetch(conv.user).catch(() => null);
  if (!user) return false;
  const f = prep(atts);
  const who = anon(client.guilds.cache.get(conv.guild));
  const embedArgs = { name: who.name, icon: who.icon, text, image: f.image, links: f.links, hasFiles: f.files.length > 0 };
  try {
    await deliver(user, { uid: conv.user, files: f.files, urls: f.urls, embedArgs, noView: true }, relayEmbed(embedArgs));
  } catch { return false; }
  rec(conv, 'staff', member.displayName, text, f.names);
  save();
  return true;
}

// Message écrit par le staff dans le salon de la conversation
async function onGuildMessage(m) {
  const ch = m.channel;
  if (!ch.topic || !ch.topic.startsWith('mm:')) return false;
  const conv = store().convs[ch.topic.slice(3)];
  if (!conv || conv.channel !== ch.id) return false;
  if (m.content.startsWith(PREFIX)) return false;
  if (m.content.startsWith('//')) return true;
  const gc = g(m.guild.id);
  if (!m.member || !isStaff(m.member, gc)) return true;
  if (!m.content && !m.attachments.size) return true;
  if (conv.claimedBy && conv.claimedBy !== m.author.id) {
    const n = await ch.send(`${m.author} this conversation is taken by <@${conv.claimedBy}>. Press **Take** on the first message to take it over.`).catch(() => null);
    if (n) setTimeout(() => n.delete().catch(() => {}), 6000);
    return true;
  }
  if (!conv.claimedBy) { await setClaim(m.client, conv, m.member); refreshCard(m.client, conv); }
  const ok = await relayToUser(m.client, conv, m.member, m.content, m.attachments);
  m.react(ok ? '✅' : '❌').catch(() => {});
  if (!ok) {
    const n = await ch.send('Could not deliver: the user has closed their DMs or blocked the bot.').catch(() => null);
    if (n) setTimeout(() => n.delete().catch(() => {}), 8000);
  }
  return true;
}

// ---------- Utilisateur -> staff ----------
async function pickGuild(client, uid) {
  const S = store(), cands = [];
  for (const gd of client.guilds.cache.values()) {
    if (g(gd.id).mm.inbound === false) continue;
    const mem = gd.members.cache.get(uid) || await gd.members.fetch(uid).catch(() => null);
    if (mem) cands.push(gd);
  }
  return cands.find((x) => x.id === S.last[uid]) || cands[0] || null;
}

async function relayToStaff(ch, conv, m) {
  const f = prep(m.attachments);
  const embedArgs = { name: m.author.username, icon: m.author.displayAvatarURL(), text: m.content, image: f.image, links: f.links, hasFiles: f.files.length > 0 };
  await deliver(ch, { uid: conv.user, files: f.files, urls: f.urls, embedArgs }, relayEmbed(embedArgs));
  rec(conv, 'user', m.author.username, m.content, f.names);
  save();
}

async function onDM(m, client) {
  if (!m.content && !m.attachments.size) return;
  const S = store(), uid = m.author.id;
  let conv = S.convs[uid], ch = null, fresh = false;
  if (conv) {
    ch = await client.channels.fetch(conv.channel).catch(() => null);
    if (!ch) { delete S.convs[uid]; save(); conv = null; }
  }
  if (!conv) {
    const guild = await pickGuild(client, uid);
    if (!guild) return;
    ({ conv, ch } = await openConv(guild, m.author, null));
    fresh = true;
  }
  await relayToStaff(ch, conv, m);
  m.react('✅').catch(() => {});
  if (fresh) {
    const gd = client.guilds.cache.get(conv.guild);
    m.channel.send({ embeds: [new EmbedBuilder().setColor(color).setDescription(`Your message was sent to the staff of **${gd ? gd.name : 'the server'}**. You will get the answer here.`)] }).catch(() => {});
  }
}

// ---------- Fermeture ----------
async function closeConv(client, conv, by, reason) {
  const gd = client.guilds.cache.get(conv.guild);
  const ch = await client.channels.fetch(conv.channel).catch(() => null);
  const text = transcriptOf(conv, gd ? gd.name : 'server');
  const name = `conversation-${conv.tag}.txt`;
  if (gd) {
    log(gd, `**Conversation fermée** : ${conv.tag} (${conv.user}) par ${by}`, 'tickets');
    await logFile(gd, 'tickets', name, text);
  }
  const u = await client.users.fetch(conv.user).catch(() => null);
  if (u) {
    u.send({ embeds: [new EmbedBuilder().setColor(color).setDescription(`Your conversation with the staff of **${gd ? gd.name : 'the server'}** was closed${reason ? `: ${reason}` : '.'}`)] }).catch(() => {});
  }
  delete store().convs[conv.user];
  save();
  if (ch) setTimeout(() => ch.delete().catch(() => {}), 3000);
}

// ---------- Panneau staff (tout se fait avec des boutons) ----------
const panelView = () => msg(card({
  title: 'Staff conversations',
  body: 'Contact someone privately through the bot. Their answers come back in a private channel, with their photos and files.',
  rows: [row(
    btn('mm:new', 'New conversation', ButtonStyle.Success, '💬'),
    btn('mm:list', 'Open conversations', ButtonStyle.Secondary),
    btn('mm:cfg', 'Settings', ButtonStyle.Secondary, '⚙️')
  )]
}));

const cfgView = (gc) => {
  const rid = staffRoleOf(gc), cid = gc.mm.category || gc.ticket.category, off = gc.mm.inbound === false;
  return {
    content: [
      `**Staff role**: ${rid ? `<@&${rid}>` : 'none (only admins see the conversations)'}`,
      `**Category**: ${cid ? `<#${cid}>` : 'none'}`,
      `**Incoming DMs**: ${off ? 'ignored' : 'open a conversation'}`
    ].join('\n'),
    components: [
      row(new RoleSelectMenuBuilder().setCustomId('mm:role').setPlaceholder('Staff role').setMinValues(0).setMaxValues(1)),
      row(new ChannelSelectMenuBuilder().setCustomId('mm:cat').setPlaceholder('Category for the conversations').setChannelTypes(ChannelType.GuildCategory).setMinValues(0).setMaxValues(1)),
      row(btn('mm:inb', off ? 'Incoming DMs: off' : 'Incoming DMs: on', off ? ButtonStyle.Secondary : ButtonStyle.Success), btn('mm:reset', 'Reset', ButtonStyle.Secondary))
    ],
    allowedMentions: { parse: [] }
  };
};

// Ouvre la conversation et envoie le premier message ; renvoie le texte de résultat
async function startConv(guild, member, target, text) {
  const S = store();
  const exist = S.convs[target.id];
  if (exist && guild.channels.cache.has(exist.channel)) return `A conversation is already open: <#${exist.channel}>`;
  if (exist) { delete S.convs[target.id]; save(); }
  const { conv, ch } = await openConv(guild, target, member);
  const intro = text || `A staff member of **${guild.name}** opened a conversation with you. Reply to this message to answer.`;
  const who = anon(guild);
  const dmArgs = { name: who.name, icon: who.icon, text: intro, image: null, links: [], hasFiles: false };
  const embedArgs = { name: member.displayName, icon: member.displayAvatarURL(), text: intro, image: null, links: [], hasFiles: false };
  try {
    await deliver(target, { uid: conv.user, files: [], urls: [], embedArgs: dmArgs, noView: true }, relayEmbed(dmArgs));
  } catch {
    delete S.convs[target.id]; save();
    ch.delete().catch(() => {});
    return `I cannot DM ${target}: their DMs are closed or they blocked the bot.`;
  }
  rec(conv, 'staff', member.displayName, intro, []);
  save();
  await ch.send({ embeds: [relayEmbed({ ...embedArgs })], components: [viewRow(conv.user)], allowedMentions: { parse: [] } }).catch(() => {});
  return `Conversation opened with ${target}: ${ch}`;
}

// ---------- Boutons, menus et formulaires ----------
async function handle(i) {
  if (!i.customId || !i.customId.startsWith('mm:')) return false;
  const [, act, arg] = i.customId.split(':');
  const eph = i.guild ? { flags: EPH } : {};

  if (['new', 'list', 'cfg', 'pick', 'msg', 'role', 'cat', 'inb', 'reset'].includes(act)) {
    if (!i.guild) return true;
    const gc = g(i.guild.id);
    if (!isStaff(i.member, gc) && !can(i.member, 'staff')) { await i.reply({ content: 'Staff only.', flags: EPH }); return true; }
    const cfgAct = ['cfg', 'role', 'cat', 'inb', 'reset'].includes(act);
    if (cfgAct && !isStaff(i.member, gc) && !can(i.member, 'staffcfg')) { await i.reply({ content: 'Settings are reserved to the admins.', flags: EPH }); return true; }

    if (act === 'new') {
      await i.reply({ content: 'Who do you want to contact?', components: [row(new UserSelectMenuBuilder().setCustomId('mm:pick').setPlaceholder('Choose the person').setMinValues(1).setMaxValues(1))], flags: EPH });
      return true;
    }
    if (act === 'pick') {
      const target = i.users.first();
      if (!target || target.bot) { await i.update({ content: 'Choose a real person (not a bot).' }); return true; }
      await i.showModal(modal(`mm:msg:${target.id}`, 'First message', [{ id: 'text', label: 'Message (optional)', long: true, required: false, max: 1500 }]));
      return true;
    }
    if (act === 'msg') {
      await i.deferReply({ flags: EPH });
      const target = await i.client.users.fetch(arg).catch(() => null);
      if (!target) { await i.editReply({ content: 'Person not found.' }); return true; }
      const res = await startConv(i.guild, i.member, target, i.fields.getTextInputValue('text').trim());
      await i.editReply({ content: res, allowedMentions: { parse: [] } });
      return true;
    }
    if (act === 'list') {
      const list = Object.values(store().convs).filter((c) => c.guild === i.guild.id);
      await i.reply({ content: list.length ? list.map((c) => `<#${c.channel}> : <@${c.user}>${c.claimedBy ? ` (taken by <@${c.claimedBy}>)` : ' (waiting)'}`).join('\n') : 'No open conversation.', allowedMentions: { parse: [] }, flags: EPH });
      return true;
    }
    if (act === 'cfg') { await i.reply({ ...cfgView(gc), flags: EPH }); return true; }
    if (act === 'role') { const r = i.roles.first(); gc.mm.staffRole = r ? r.id : null; }
    if (act === 'cat') { const c = i.channels.first(); gc.mm.category = c ? c.id : null; }
    if (act === 'inb') gc.mm.inbound = gc.mm.inbound === false;
    if (act === 'reset') { gc.mm.staffRole = null; gc.mm.category = null; gc.mm.inbound = true; }
    save();
    await i.update(cfgView(gc));
    return true;
  }

  if (!i.isButton()) return false;
  const uid = arg;
  const conv = store().convs[uid];
  if (!conv) { await i.reply({ content: 'This conversation is over.', ...eph }); return true; }

  if (act === 'view') {
    const ok = i.guild ? isStaff(i.member, g(i.guild.id)) : false;
    if (!ok) { await i.reply({ content: 'Not allowed.', ...eph }); return true; }
    const gd = i.client.guilds.cache.get(conv.guild);
    const text = transcriptOf(conv, gd ? gd.name : 'server');
    await i.reply({ content: `Full conversation (${(conv.msgs || []).length} messages).`, files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: `conversation-${conv.tag}.txt` })], ...eph });
    return true;
  }

  if (!i.guild || !isStaff(i.member, g(i.guild.id))) { await i.reply({ content: 'Staff only.', ...eph }); return true; }
  if (act === 'take') { await setClaim(i.client, conv, i.member); await i.update(controlCard(conv)); return true; }
  if (act === 'release') { await setClaim(i.client, conv, null); await i.update(controlCard(conv)); return true; }
  if (act === 'close') {
    await i.reply({ content: 'Closing the conversation...', flags: EPH });
    await closeConv(i.client, conv, i.user, '');
    return true;
  }
  return false;
}

// ---------- Commande : envoie juste le panneau ----------
async function command(m) {
  const gc = g(m.guild.id);
  if (!isStaff(m.member, gc) && !can(m.member, 'staff')) return m.reply(info('You cannot use this command.'));
  await m.channel.send(panelView());
  return m.delete().catch(() => {});
}

module.exports = { command, onGuildMessage, onDM, handle };

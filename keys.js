const crypto = require('crypto');
const { ButtonStyle: BS, StringSelectMenuBuilder, UserSelectMenuBuilder, RoleSelectMenuBuilder, ChannelSelectMenuBuilder, ChannelType, PermissionFlagsBits: P } = require('discord.js');
const { g, save } = require('./db');
const { card, msg, info, row, btn, modal, EPH } = require('./ui');
const { isOwner, isKeyAdmin } = require('./perms');
const { log } = require('./logs');

const PAGE = 10;
const state = new Map(); // id du message admin -> { page, sel }
const STATUS = { none: 'not validated', pending: 'pending', validated: 'validated' };
const find = (gc, key) => gc.keys.list.find((x) => x.key === key);

const defaultRoles = (gc) => (gc.keys.rewardRoles && gc.keys.rewardRoles.length ? gc.keys.rewardRoles : (gc.keys.rewardRole ? [gc.keys.rewardRole] : []));

// Donne les rôles de la key (ceux de la key, sinon ceux par défaut) et retient ceux ajoutés par la key
async function grantRoles(guild, member, k, gc) {
  const ids = (k.roles && k.roles.length ? k.roles : defaultRoles(gc)).filter((r) => guild.roles.cache.has(r));
  const added = [], all = [];
  for (const r of ids) {
    if (member.roles.cache.has(r)) { all.push(r); continue; }
    if (await member.roles.add(r, 'Key validée').then(() => true).catch(() => false)) { added.push(r); all.push(r); }
  }
  k.granted = added; save();
  return all;
}

// Retire les rôles donnés par cette key (sauf si une autre key validée de la même personne les donne aussi)
async function revokeRoles(guild, gc, k) {
  if (!k.owner || !k.granted || !k.granted.length) return;
  const mem = await guild.members.fetch(k.owner).catch(() => null);
  if (mem) {
    const others = gc.keys.list.filter((o) => o !== k && o.owner === k.owner && o.status === 'validated');
    const effective = (o) => (o.roles && o.roles.length ? o.roles : defaultRoles(gc));
    for (const r of k.granted) {
      const holder = others.find((o) => effective(o).includes(r));
      if (holder) { holder.granted = holder.granted || []; if (!holder.granted.includes(r)) holder.granted.push(r); continue; }
      if (mem.roles.cache.has(r)) await mem.roles.remove(r, 'Key retirée').catch(() => {});
    }
  }
  k.granted = [];
}

// ---------- Accès aux salons par key ----------
const ACCESS = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, Connect: true, Speak: true };
const CHAN_TYPES = [ChannelType.GuildText, ChannelType.GuildVoice, ChannelType.GuildCategory, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildStageVoice];

// Donne l'accès aux salons de la key (permission propre à la personne). Un accès déjà réglé à la main n'est jamais touché.
async function grantChannels(guild, member, k, gc) {
  const mine = gc.keys.list.filter((o) => o !== k && o.owner === k.owner && o.status === 'validated');
  const got = [], all = [];
  for (const cid of (k.channels || [])) {
    const ch = guild.channels.cache.get(cid);
    if (!ch || !ch.permissionOverwrites) continue;
    all.push(cid);
    if (ch.permissionOverwrites.cache.has(member.id)) {
      if (mine.some((o) => (o.grantedChannels || []).includes(cid))) got.push(cid);
      continue;
    }
    if (await ch.permissionOverwrites.edit(member, ACCESS, { reason: 'Key validée' }).then(() => true).catch(() => false)) got.push(cid);
  }
  k.grantedChannels = got; save();
  return all;
}

// Retire l'accès donné par cette key (sauf si une autre key validée de la même personne donne aussi ce salon)
async function revokeChannels(guild, gc, k) {
  if (k.owner && k.grantedChannels && k.grantedChannels.length) {
    const others = gc.keys.list.filter((o) => o !== k && o.owner === k.owner && o.status === 'validated');
    for (const cid of k.grantedChannels) {
      const holder = others.find((o) => (o.channels || []).includes(cid));
      if (holder) { holder.grantedChannels = holder.grantedChannels || []; if (!holder.grantedChannels.includes(cid)) holder.grantedChannels.push(cid); continue; }
      const ch = guild.channels.cache.get(cid);
      if (ch && ch.permissionOverwrites && ch.permissionOverwrites.cache.has(k.owner)) await ch.permissionOverwrites.delete(k.owner, 'Key retirée').catch(() => {});
    }
  }
  k.grantedChannels = [];
}

const revokeAll = async (guild, gc, k) => { await revokeRoles(guild, gc, k); await revokeChannels(guild, gc, k); };

function createKeys(i, gc, st, d) {
  for (let c = 0; c < d.n; c++) {
    const key = genKey(gc);
    const nk = { key, owner: d.uid, note: d.note, createdBy: i.user.id, createdAt: Date.now(), status: 'none', validatedAt: null };
    if (d.roles.length) nk.roles = [...d.roles];
    if (d.channels.length) nk.channels = [...d.channels];
    gc.keys.list.push(nk);
    st.sel = key;
  }
  save();
  st.page = Math.floor((gc.keys.list.length - 1) / PAGE);
  log(i.guild, `**Key(s) créée(s)** : ${d.n} par ${i.user}${d.uid ? ` pour <@${d.uid}>` : ''}${d.roles.length ? ` (rôles : ${d.roles.map((r) => `<@&${r}>`).join(' ')})` : ''}`, 'keys');
}

function genKey(gc) {
  let k;
  do {
    const h = crypto.randomBytes(6).toString('hex').toUpperCase();
    k = `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
  } while (find(gc, k));
  return k;
}

// ---------- Panel public (+keyP) ----------
function publicView(guild) {
  const p = g(guild.id).keys.panel;
  return msg(card({
    title: p.title, body: p.message, image: p.image, footer: false,
    rows: [row(btn('ky:validate', 'Validate my key', BS.Primary), btn('ky:view', 'View my key'))]
  }));
}

// ---------- Panel admin (+keyA, affiché en privé) ----------
function draftView(guild, st) {
  const d = st.draft;
  const rs = new RoleSelectMenuBuilder().setCustomId('ky:a:droles').setPlaceholder('Rôle(s) que donnera la key (vide = rôles par défaut)').setMinValues(0).setMaxValues(10);
  const dr = d.roles.filter((r) => guild.roles.cache.has(r)).slice(0, 10);
  if (dr.length) rs.setDefaultRoles(dr);
  const cs = new ChannelSelectMenuBuilder().setCustomId('ky:a:dchans').setPlaceholder('Salons / catégories accessibles (optionnel)').setChannelTypes(CHAN_TYPES).setMinValues(0).setMaxValues(10);
  const dc = d.channels.filter((c) => guild.channels.cache.has(c)).slice(0, 10);
  if (dc.length) cs.setDefaultChannels(dc);
  const body = [
    `Tu vas créer **${d.n}** key${d.n > 1 ? 's' : ''}.`,
    `**Personne** : ${d.uid ? `<@${d.uid}>` : '*non attribuée*'}  |  **Note** : ${d.note || '*aucune*'}`,
    `**Rôles** : ${d.roles.length ? d.roles.map((r) => `<@&${r}>`).join(' ') : '*par défaut*'}`,
    `**Salons** : ${d.channels.length ? d.channels.map((c) => `<#${c}>`).join(' ') : '*aucun*'}`,
    '', 'Choisis le rôle spécial de la key, puis clique sur **Créer**.'
  ].join('\n');
  return msg(card({ title: 'Keys : nouvelle key', body, rows: [row(rs), row(cs), row(btn('ky:a:dconfirm', 'Créer', BS.Success), btn('ky:a:dcancel', 'Annuler', BS.Danger))] }));
}

function adminView(guild, st) {
  if (st.draft) return draftView(guild, st);
  const gc = g(guild.id);
  const list = gc.keys.list;
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  st.page = Math.min(Math.max(st.page, 0), pages - 1);
  const slice = list.slice(st.page * PAGE, (st.page + 1) * PAGE);
  const sel = st.sel && find(gc, st.sel);
  if (!sel) st.sel = null;

  const nameOf = (id) => (guild.members.cache.get(id)?.user.username || id);
  const lines = slice.map((k) => `${k.key === st.sel ? '**>** ' : ''}\`${k.key}\` : ${k.owner ? `<@${k.owner}>` : '*non attribuée*'} (${STATUS[k.status]})${(k.roles && k.roles.length) || (k.channels && k.channels.length) ? ` · ${(k.roles || []).length} rôle(s), ${(k.channels || []).length} salon(s)` : ''}`);
  const body = [
    `**Keys** : ${list.length}  |  **Attribuées** : ${list.filter((k) => k.owner).length}  |  **Validées** : ${list.filter((k) => k.status === 'validated').length}  |  Page ${st.page + 1}/${pages}`,
    '',
    lines.join('\n') || '*Aucune key. Clique sur « Créer une key ».*',
    sel ? `\n**Sélection** : \`${sel.key}\`\n**Personne** : ${sel.owner ? `<@${sel.owner}>` : '*aucune*'}  |  **Statut** : ${STATUS[sel.status]}\n**Note** : ${sel.note || '*aucune*'}\n**Rôles** : ${(sel.roles && sel.roles.length) ? sel.roles.map((r) => `<@&${r}>`).join(' ') : '*par défaut*'}\n**Salons** : ${(sel.channels && sel.channels.length) ? sel.channels.map((c) => `<#${c}>`).join(' ') : '*aucun*'}\nCréée par <@${sel.createdBy}> <t:${Math.floor(sel.createdAt / 1000)}:R>` : '\nChoisis une key dans le menu pour la gérer.'
  ].join('\n');

  const rows = [row(btn('ky:a:create', 'Créer une key', BS.Primary), btn('ky:a:prev', '◀').setDisabled(st.page === 0), btn('ky:a:next', '▶').setDisabled(st.page >= pages - 1))];
  if (slice.length) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId('ky:a:sel').setPlaceholder('Choisir une key')
      .addOptions(slice.map((k) => ({ label: k.key, description: (k.owner ? `Attribuée à ${nameOf(k.owner)}` : 'Non attribuée').slice(0, 100), value: k.key, default: k.key === st.sel })))));
    rows.push(row(new UserSelectMenuBuilder().setCustomId('ky:a:user').setPlaceholder('Attribuer la key choisie à une personne').setMinValues(1).setMaxValues(1)));
    const rs = new RoleSelectMenuBuilder().setCustomId('ky:a:roles').setPlaceholder('Rôles donnés par la key choisie (vide = rôles par défaut)').setMinValues(0).setMaxValues(10);
    const dr = sel && sel.roles ? sel.roles.filter((r) => guild.roles.cache.has(r)).slice(0, 10) : [];
    if (dr.length) rs.setDefaultRoles(dr);
    rows.push(row(rs));
    const cs = new ChannelSelectMenuBuilder().setCustomId('ky:a:channels').setPlaceholder('Salons / catégories accessibles avec la key choisie').setChannelTypes(CHAN_TYPES).setMinValues(0).setMaxValues(10);
    const dc = sel && sel.channels ? sel.channels.filter((c) => guild.channels.cache.has(c)).slice(0, 10) : [];
    if (dc.length) cs.setDefaultChannels(dc);
    rows.push(row(cs));
    rows.push(row(
      btn('ky:a:unassign', 'Retirer l\'attribution').setDisabled(!sel),
      btn('ky:a:reset', 'Réinitialiser la validation').setDisabled(!sel),
      btn('ky:a:delete', 'Supprimer la key', BS.Danger).setDisabled(!sel)
    ));
  }
  return msg(card({ title: 'Keys : administration', body, rows }));
}

async function dm(client, uid, text) {
  const u = await client.users.fetch(uid).catch(() => null);
  if (u) await u.send(info(text)).catch(() => {});
}

async function handle(i) {
  const id = i.customId;
  if (!id.startsWith('ky:')) return false;
  if (!i.guild) return true;
  const gc = g(i.guild.id);
  const deny = (t = 'Réservé aux admins des keys.') => i.reply({ content: t, flags: EPH });

  // ----- membres -----
  if (id === 'ky:view') {
    const mine = gc.keys.list.filter((k) => k.owner === i.user.id);
    const text = mine.length
      ? '## Your keys\n' + mine.map((k) => `\`${k.key}\` : ${STATUS[k.status]}${k.status === 'validated' && k.validatedAt ? ` (<t:${Math.floor(k.validatedAt / 1000)}:R>)` : ''}${k.status === 'validated' && k.channels && k.channels.length ? ` · ${k.channels.map((c) => `<#${c}>`).join(' ')}` : ''}`).join('\n')
      : 'No key is assigned to you.';
    await i.reply(info(text, EPH));
    return true;
  }
  if (id === 'ky:validate') {
    await i.showModal(modal('ky:vmodal', 'Validate my key', [{ id: 'key', label: 'Your key', required: true, max: 30 }]));
    return true;
  }
  if (id === 'ky:vmodal') {
    const key = i.fields.getTextInputValue('key').trim().toUpperCase();
    const k = find(gc, key);
    if (!k) {
      log(i.guild, `**Key refusée** : ${i.user} a essayé une key qui n'existe pas.`, 'keys');
      await i.reply(info('This key does not exist.', EPH));
      return true;
    }
    if (k.owner && k.owner !== i.user.id) {
      log(i.guild, `**Key refusée** : ${i.user} a essayé la key \`${k.key}\` attribuée à <@${k.owner}>.`, 'keys');
      await i.reply(info('This key is assigned to someone else.', EPH));
      return true;
    }
    if (k.status === 'validated') { await i.reply(info('This key is already validated.', EPH)); return true; }

    const claimed = !k.owner;
    k.owner = i.user.id; k.status = 'validated'; k.validatedAt = Date.now(); save();
    const given = await grantRoles(i.guild, i.member, k, gc);
    const chans = await grantChannels(i.guild, i.member, k, gc);
    if (!given.length && !chans.length) log(i.guild, `**Key sans rôle ni salon** : \`${k.key}\` validée par ${i.user} mais rien n'a pu être donné (rien de réglé ou rôle du bot trop bas).`, 'keys');
    log(i.guild, `**Key validée** : \`${k.key}\` par ${i.user}${claimed ? ' (key libre, attribuée à cette personne)' : ''}`, 'keys');
    await i.reply(info(`Your key \`${k.key}\` is **validated**.${given.length ? ` Role${given.length > 1 ? 's' : ''}: ${given.map((r) => `<@&${r}>`).join(' ')}` : ''}${chans.length ? ` Access: ${chans.map((c) => `<#${c}>`).join(' ')}` : ''}`, EPH));
    return true;
  }

  // ----- admin -----
  if (id.startsWith('ky:a:')) {
    if (!isKeyAdmin(i.member)) { await deny(); return true; }
    if (id === 'ky:a:open') {
      const st = { page: 0, sel: null };
      const v = adminView(i.guild, st);
      await i.reply({ ...v, flags: v.flags | EPH });
      const m = await i.fetchReply().catch(() => null);
      if (m) state.set(m.id, st);
      return true;
    }
    const st = state.get(i.message?.id) || { page: 0, sel: null };
    const refresh = () => { state.set(i.message.id, st); return i.update(adminView(i.guild, st)); };

    if (id === 'ky:a:prev') { st.page--; await refresh(); return true; }
    if (id === 'ky:a:next') { st.page++; await refresh(); return true; }
    if (id === 'ky:a:sel') { st.sel = i.values[0]; await refresh(); return true; }

    if (id === 'ky:a:create') {
      await i.showModal(modal('ky:a:cmodal', 'Créer des keys', [
        { id: 'user', label: 'Personne (ID ou mention, vide = non attribuée)', max: 40 },
        { id: 'role', label: 'ID du rôle donné par la key (vide = choisir après)', max: 100 },
        { id: 'note', label: 'Note (optionnel)', max: 80 },
        { id: 'count', label: 'Nombre de keys (1-10)', max: 2, value: '1' }
      ]));
      return true;
    }
    if (id === 'ky:a:cmodal') {
      const uid = (i.fields.getTextInputValue('user').match(/\d{17,20}/) || [])[0] || null;
      const note = i.fields.getTextInputValue('note').trim() || null;
      const n = Math.min(10, Math.max(1, parseInt(i.fields.getTextInputValue('count'), 10) || 1));
      if (uid && !(await i.guild.members.fetch(uid).catch(() => null))) { await i.reply({ content: 'Membre introuvable sur ce serveur.', flags: EPH }); return true; }
      const roleIds = [...new Set(i.fields.getTextInputValue('role').match(/\d{17,20}/g) || [])];
      const bad = roleIds.filter((r) => !i.guild.roles.cache.has(r));
      if (bad.length) { await i.reply({ content: `Rôle introuvable sur ce serveur : ${bad.join(', ')}`, flags: EPH }); return true; }
      const d = { uid, note, n, roles: roleIds.slice(0, 10), channels: [] };
      if (d.roles.length) { createKeys(i, gc, st, d); await refresh(); return true; }
      st.draft = d;
      await refresh();
      return true;
    }
    if (id === 'ky:a:droles' || id === 'ky:a:dchans' || id === 'ky:a:dcancel' || id === 'ky:a:dconfirm') {
      if (!st.draft) { await i.reply({ content: 'Rien à créer, rouvre « Créer une key ».', flags: EPH }); return true; }
      const d = st.draft;
      if (id === 'ky:a:droles') { d.roles = [...i.values]; await refresh(); return true; }
      if (id === 'ky:a:dchans') { d.channels = [...i.values]; await refresh(); return true; }
      if (id === 'ky:a:dcancel') { st.draft = null; await refresh(); return true; }
      createKeys(i, gc, st, d);
      st.draft = null;
      await refresh();
      return true;
    }

    const k = st.sel && find(gc, st.sel);
    if (['ky:a:user', 'ky:a:roles', 'ky:a:channels', 'ky:a:unassign', 'ky:a:reset', 'ky:a:delete'].includes(id) && !k) { await i.reply({ content: 'Choisis d\'abord une key.', flags: EPH }); return true; }

    if (id === 'ky:a:user') {
      const u = i.users.first();
      if (!u || u.bot) { await i.reply({ content: 'Choisis une personne (pas un bot).', flags: EPH }); return true; }
      await revokeAll(i.guild, gc, k);
      k.owner = u.id; k.status = 'none'; k.validatedAt = null; save();
      log(i.guild, `**Key attribuée** : \`${k.key}\` à <@${u.id}> par ${i.user}`, 'keys');
      await refresh(); return true;
    }
    if (id === 'ky:a:roles') {
      // Si la key est déjà validée, les rôles de la personne sont mis à jour tout de suite
      const live = k.status === 'validated' && k.owner;
      if (live) await revokeRoles(i.guild, gc, k);
      k.roles = [...i.values]; save();
      if (live) { const mem = await i.guild.members.fetch(k.owner).catch(() => null); if (mem) await grantRoles(i.guild, mem, k, gc); }
      await refresh(); return true;
    }
    if (id === 'ky:a:channels') {
      const live = k.status === 'validated' && k.owner;
      if (live) await revokeChannels(i.guild, gc, k);
      k.channels = [...i.values]; save();
      if (live) { const mem = await i.guild.members.fetch(k.owner).catch(() => null); if (mem) await grantChannels(i.guild, mem, k, gc); }
      await refresh(); return true;
    }
    if (id === 'ky:a:reset') {
      await revokeAll(i.guild, gc, k);
      k.status = 'none'; k.validatedAt = null; save();
      log(i.guild, `**Validation réinitialisée** : \`${k.key}\` par ${i.user}`, 'keys');
      await refresh(); return true;
    }
    if (id === 'ky:a:unassign' || id === 'ky:a:delete') {
      if (!isOwner(i.guild, i.user.id)) { await deny('Seuls les owners peuvent retirer ou supprimer une key.'); return true; }
      await revokeAll(i.guild, gc, k);
      if (id === 'ky:a:unassign') {
        log(i.guild, `**Attribution retirée** : \`${k.key}\` (était à <@${k.owner}>) par ${i.user}`, 'keys');
        k.owner = null; k.status = 'none'; k.validatedAt = null;
      } else {
        gc.keys.list = gc.keys.list.filter((x) => x.key !== k.key);
        log(i.guild, `**Key supprimée** : \`${k.key}\` par ${i.user}`, 'keys');
        st.sel = null;
      }
      save(); await refresh(); return true;
    }
  }
  return false;
}

async function run(m, cmd) {
  if (!isKeyAdmin(m.member)) return m.reply(info('Réservé aux admins des keys.')).then((s) => setTimeout(() => s.delete().catch(() => {}), 5000));
  if (cmd === 'keyp') {
    await m.channel.send(publicView(m.guild));
    return m.delete().catch(() => {});
  }
  await m.channel.send(msg(card({
    title: 'Keys : administration', body: 'Réservé aux admins des keys. Le panel s\'ouvre en privé, toi seul le vois.',
    rows: [row(btn('ky:a:open', 'Ouvrir le panel admin', BS.Primary))], footer: false
  })));
  return m.delete().catch(() => {});
}

module.exports = { handle, run };

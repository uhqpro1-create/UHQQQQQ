const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'db.json');

const db = { guilds: {}, bot: { status: '+help', stream: false, url: 'https://twitch.tv/discord' }, tempbans: [], giveaways: [], xp: {}, jailed: {}, warns: {}, vc: {}, tlang: {}, mm: { convs: {}, last: {} } };
try { Object.assign(db, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch {}

// Sauvegarde externe optionnelle (Render gratuit efface le disque à chaque redémarrage)
const GIST = process.env.GIST_ID, GH = process.env.GITHUB_TOKEN;
const gh = () => ({ Authorization: `Bearer ${GH}`, 'User-Agent': 'bot-basique', Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' });

async function init() {
  if (!GIST || !GH) return;
  try {
    const r = await fetch(`https://api.github.com/gists/${GIST}`, { headers: gh() });
    const j = await r.json();
    const f = j.files && j.files['db.json'];
    if (f && f.content && f.content.trim().length > 2) { Object.assign(db, JSON.parse(f.content)); console.log('Données chargées depuis le Gist.'); }
  } catch (e) { console.error('Gist indisponible :', e.message); }
}

async function pushGist() {
  if (!GIST || !GH) return;
  try {
    await fetch(`https://api.github.com/gists/${GIST}`, { method: 'PATCH', headers: gh(), body: JSON.stringify({ files: { 'db.json': { content: JSON.stringify(db) } } }) });
  } catch (e) { console.error('Sauvegarde Gist échouée :', e.message); }
}

// Sauvegarde dans un salon Discord privé « bot-basique-data » : un seul message avec db.json en pièce jointe
const DATA_CHANNEL = 'bot-basique-data';
let dClient = null, dChannel = null, dMsgId = null, dtimer = null, dBusy = false, dAgain = false;

async function findDataChannel(client) {
  for (const gd of client.guilds.cache.values()) {
    const c = gd.channels.cache.find((x) => x.type === 0 && x.name === DATA_CHANNEL);
    if (c) return c;
  }
  const gd = client.guilds.cache.first();
  if (!gd) return null;
  return gd.channels.create({
    name: DATA_CHANNEL, type: 0, topic: 'Sauvegarde automatique du bot (ne pas supprimer)',
    permissionOverwrites: [
      { id: gd.id, deny: ['ViewChannel'] },
      { id: client.user.id, allow: ['ViewChannel', 'SendMessages', 'ReadMessageHistory', 'AttachFiles'] }
    ]
  }).catch((e) => { console.error('Création du salon de données impossible :', e.message); return null; });
}

async function initDiscord(client) {
  dClient = client;
  try {
    dChannel = await findDataChannel(client);
    if (!dChannel) return;
    const msgs = await dChannel.messages.fetch({ limit: 50 });
    const m = msgs.filter((x) => x.author.id === client.user.id && x.attachments.some((a) => a.name === 'db.json')).first();
    if (m) {
      dMsgId = m.id;
      const att = m.attachments.find((a) => a.name === 'db.json');
      const r = await fetch(att.url);
      const snap = JSON.parse(await r.text());
      if ((snap.savedAt || 0) > (db.savedAt || 0)) {
        for (const k of Object.keys(db)) delete db[k];
        Object.assign(db, snap);
        console.log('Données chargées depuis le salon ' + DATA_CHANNEL + '.');
        try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {}
      } else console.log('Données locales plus récentes que le salon ' + DATA_CHANNEL + ', conservées.');
    } else {
      db.savedAt = Date.now();
      await pushDiscord();
    }
  } catch (e) { console.error('Salon de données indisponible :', e.message); }
}

async function pushDiscord() {
  if (!dClient || !dChannel) return;
  if (dBusy) { dAgain = true; return; }
  dBusy = true;
  try {
    const { AttachmentBuilder } = require('discord.js');
    const buf = Buffer.from(JSON.stringify(db), 'utf8');
    if (buf.length > 24 * 1024 * 1024) { console.error('Sauvegarde trop grosse pour Discord.'); return; }
    const payload = { content: `Sauvegarde du <t:${Math.floor(Date.now() / 1000)}:F>`, files: [new AttachmentBuilder(buf, { name: 'db.json' })] };
    let done = false;
    if (dMsgId) {
      const old = await dChannel.messages.fetch(dMsgId).catch(() => null);
      if (old) { await old.edit({ ...payload, attachments: [] }).then(() => { done = true; }).catch(() => {}); }
    }
    if (!done) {
      const sent = await dChannel.send(payload);
      const prev = dMsgId; dMsgId = sent.id;
      if (prev) dChannel.messages.delete(prev).catch(() => {});
    }
  } catch (e) { console.error('Sauvegarde Discord échouée :', e.message); }
  finally { dBusy = false; if (dAgain) { dAgain = false; pushDiscord(); } }
}

let timer = null, gtimer = null;
function save() {
  db.savedAt = Date.now();
  if (dChannel) { clearTimeout(dtimer); dtimer = setTimeout(pushDiscord, 10000); }
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {}
  }, 300);
  if (GIST && GH) { clearTimeout(gtimer); gtimer = setTimeout(pushGist, 5000); }
}
const flush = async () => { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {} await pushGist(); await pushDiscord(); };

const defaults = () => ({
  owners: [], protectedRoles: [], logs: null,
  logTypes: { mod: true, members: true, messages: true, tickets: true, protect: true, jail: true, keys: true },
  protect: { spam: false, invites: false, links: false, mentions: false, raid: false },
  perms: {}, rankRoles: [], style: 'v2', msgStyle: 'embed', trap: { channel: null }, mm: { category: null, staffRole: null, inbound: true },
  welcome: { on: false, channel: null, message: 'Welcome {user} to **{server}**!' },
  autorole: [], fastping: [], verifyRole: null, verifyRoles: [], verifyRemove: [],
  verify: { title: '', message: 'Click the button to access the server.', image: null, label: 'Verify' },
  keys: { list: [], adminRoles: [], rewardRole: null, rewardRoles: [], category: null, panel: { title: 'Key validation', message: 'Enter your key with **Validate my key**: it is validated instantly. Click **View my key** to see your keys.', image: null } },
  xp: { on: false, rate: 15, cooldown: 60, channel: null, message: 'GG {user}, you reached level {level}!', rewards: {} },
  jail: { on: false, guilds: [], role: null, auto: true },
  vocal: { channel: null, category: null, name: "{user}'s voice", stay: null },
  rolepanel: { mode: 'buttons', exclusive: false, roles: [], title: 'Choose your roles', message: 'Click to get or remove a role.', image: null },
  avis: { channel: null, title: 'Your opinion matters', message: 'Click the button to leave a review. It will be posted live.', image: null, count: 0, sum: 0 },
  dmbtn: { title: 'Message', message: 'Click the button below to receive a message by DM.', label: 'Receive the message', image: null, embedTitle: null, embedMessage: 'Hello {user}, welcome to {server}!', embedImage: null },
  ticket: { types: {}, mode: 'buttons', title: 'Support', message: 'Click below to open a ticket.', image: null, category: null, staffRole: null, options: ['Support'], dm: false, lang: false }
});

// Anciens textes par défaut en français -> anglais (les textes modifiés à la main ne sont pas touchés)
const OLD = {
  'Clique ci-dessous pour ouvrir un ticket.': 'Click below to open a ticket.',
  'Bienvenue {user} sur **{server}** !': 'Welcome {user} to **{server}**!',
  'Vérification': 'Verification',
  'Clique sur le bouton pour accéder au serveur.': 'Click the button to access the server.',
  'Se vérifier': 'Verify',
  'Validation de key': 'Key validation',
  'GG {user}, tu passes niveau {level} !': 'GG {user}, you reached level {level}!',
  'Choisis tes rôles': 'Choose your roles',
  'Clique pour obtenir ou retirer un rôle.': 'Click to get or remove a role.',
  'Ton avis compte': 'Your opinion matters',
  'Clique sur le bouton pour laisser un avis. Il sera publié en direct.': 'Click the button to leave a review. It will be posted live.',
  'Vocal de {user}': "{user}'s voice"
};
const OLD_KEYS = /^Entre ta key avec \*\*Valider ma key\*\*/;
function migrate(o) {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string') {
      if (OLD[v]) o[k] = OLD[v];
      else if (OLD_KEYS.test(v)) o[k] = 'Enter your key with **Validate my key**: it is validated instantly. Click **View my key** to see your keys.';
    } else if (v && typeof v === 'object' && !Array.isArray(v) && k !== 'list') migrate(v);
  }
}
let migrated = false;
function g(id) {
  if (!migrated) { migrated = true; for (const gid of Object.keys(db.guilds)) migrate(db.guilds[gid]); }
  const d = defaults();
  if (!db.guilds[id]) db.guilds[id] = d;
  const cur = db.guilds[id];
  for (const k of Object.keys(d)) {
    if (cur[k] === undefined) cur[k] = d[k];
    else if (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) cur[k] = { ...d[k], ...cur[k] };
  }
  return cur;
}

module.exports = { db, g, save, init, flush, initDiscord };

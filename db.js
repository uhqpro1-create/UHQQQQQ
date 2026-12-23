const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'db.json');

const db = { guilds: {}, bot: { status: '+help', stream: false, url: 'https://twitch.tv/discord' }, tempbans: [], giveaways: [], dogs: {}, xp: {}, boards: {}, marriages: {}, adoptions: {}, jailed: {}, warns: {}, vc: {}, tlang: {} };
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

// Sauvegarde dans le salon Discord réglé dans config.json : un seul message avec db.json en pièce jointe
const config = require('./config.json');
const OLD_CHANNEL = 'bot-basique-data'; // ancien salon, lu une fois pour ne rien perdre
let dClient = null, dChannel = null, dMsgId = null, dtimer = null, dBusy = false, dAgain = false;

async function findDataChannel(client) {
  const c = await client.channels.fetch(config.dataChannel).catch(() => null);
  if (c && c.guildId === config.dataGuild && c.isTextBased()) return c;
  console.error(`Salon de données ${config.dataChannel} introuvable : vérifie que le bot est sur le serveur ${config.dataGuild} et qu'il voit le salon.`);
  return null;
}

async function lastSave(channel, client) {
  const msgs = await channel.messages.fetch({ limit: 50 });
  return msgs.filter((x) => x.author.id === client.user.id && x.attachments.some((a) => a.name === 'db.json')).first() || null;
}

async function initDiscord(client) {
  dClient = client;
  try {
    const channel = await findDataChannel(client);
    if (!channel) return;
    let m = await lastSave(channel, client);
    if (m) dMsgId = m.id;
    else {
      const old = client.guilds.cache.map((gd) => gd.channels.cache.find((x) => x.type === 0 && x.name === OLD_CHANNEL)).find(Boolean);
      if (old) m = await lastSave(old, client);
    }
    if (m) {
      const r = await fetch(m.attachments.find((a) => a.name === 'db.json').url);
      if (!r.ok) throw new Error(`téléchargement de la sauvegarde : ${r.status}`);
      const snap = JSON.parse(await r.text());
      if ((snap.savedAt || 0) > (db.savedAt || 0)) {
        for (const k of Object.keys(db)) delete db[k];
        Object.assign(db, snap);
        console.log('Données chargées depuis le salon de sauvegarde.');
        try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {}
      }
    }
    dChannel = channel; // activé seulement après la lecture, pour ne jamais écraser la sauvegarde
    if (!dMsgId) { db.savedAt = db.savedAt || Date.now(); await pushDiscord(); }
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
  if (dChannel && !dtimer) dtimer = setTimeout(() => { dtimer = null; pushDiscord(); }, 10000);
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {}
  }, 300);
  if (GIST && GH) { clearTimeout(gtimer); gtimer = setTimeout(pushGist, 5000); }
}
const flush = async () => { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {} await pushGist(); await pushDiscord(); };

const defaults = () => ({
  owners: [], protectedRoles: [], logs: null,
  logTypes: { mod: true, members: true, messages: true, tickets: true, protect: true, jail: true },
  protect: { spam: false, invites: false, links: false, mentions: false, raid: false },
  perms: {}, rankRoles: [], style: 'v2', msgStyle: 'embed', trap: { channel: null },
  welcome: { on: false, channel: null, message: "Bienvenue {user} sur **{server}** !" },
  autorole: [], fastping: [], verifyRole: null, verifyRoles: [], verifyRemove: [],
  verify: { title: '', message: "Clique sur le bouton pour accéder au serveur.", image: null, label: "Se vérifier" },
  prefix: '+',
  mod: { muteTimes: ['10m', '30m', '1h', '1d'], banTimes: ['10m', '1h', '1d', '7d'], warnLimit: 3, warnMute: '1h', spamCount: 6, spamSeconds: 5, spamMute: '5m', mentionLimit: 5, raidCount: 6, raidSeconds: 10, raidMute: '10m' },
  dogRoles: [],
  xp: { on: true, rate: 15, cooldown: 60, channel: null, message: 'GG {user}, tu passes niveau {level} !', rewards: {} }, marryRole: null,
  jail: { on: false, guilds: [], role: null, auto: true },
  vocal: { channel: null, category: null, name: "Vocal de {user}", stay: null },
  rolepanel: { mode: 'buttons', exclusive: false, roles: [], title: "Choisis tes rôles", message: "Clique pour obtenir ou retirer un rôle.", image: null },
  dmbtn: { title: 'Message', message: "Clique sur le bouton pour recevoir un message en MP.", label: "Recevoir le message", image: null, embedTitle: null, embedMessage: "Salut {user}, bienvenue sur {server} !", embedImage: null },
  ticket: { types: {}, mode: 'buttons', title: 'Support', message: "Clique ci-dessous pour ouvrir un ticket.", image: null, category: null, staffRole: null, options: ['Support'], dm: false, lang: false }
});

// Anciens textes par défaut en français -> anglais (les textes modifiés à la main ne sont pas touchés)
// Anciens textes par défaut en anglais -> français (les textes modifiés à la main ne sont pas touchés)
const OLD = {
  "Bienvenue {user} sur **{server}** !": "Bienvenue {user} sur **{server}** !",
  "Clique ci-dessous pour ouvrir un ticket.": "Clique ci-dessous pour ouvrir un ticket.",
  "Clique sur le bouton pour accéder au serveur.": "Clique sur le bouton pour accéder au serveur.",
  "Se vérifier": "Se vérifier",
  "GG {user}, tu passes niveau {level} !": "GG {user}, tu passes niveau {level} !",
  "Choisis tes rôles": "Choisis tes rôles",
  "Clique pour obtenir ou retirer un rôle.": "Clique pour obtenir ou retirer un rôle.",
  "{user}'s voice": "Vocal de {user}",
  "Clique sur le bouton pour recevoir un message en MP.": "Clique sur le bouton pour recevoir un message en MP.",
  "Recevoir le message": "Recevoir le message",
  "Salut {user}, bienvenue sur {server} !": "Salut {user}, bienvenue sur {server} !"
};
function migrate(o) {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string') {
      if (OLD[v]) o[k] = OLD[v];
    } else if (v && typeof v === 'object' && !Array.isArray(v)) migrate(v);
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

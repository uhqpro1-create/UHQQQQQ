const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'db.json');

const db = { guilds: {}, bot: { status: '+help', stream: false, url: 'https://twitch.tv/discord' }, tempbans: [], giveaways: [], xp: {}, jailed: {}, warns: {}, vc: {}, tlang: {} };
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

// Sauvegarde dans un salon Discord privé (aucune clé nécessaire) quand le Gist n'est pas configuré
const DCH = 'bot-basique-data';
let dclient = null, dchan = null, dlast = [], dready = false;
const useDiscord = () => !(GIST && GH);

async function findDataChannel(client) {
  for (const guild of client.guilds.cache.values()) {
    await guild.channels.fetch().catch(() => {});
    const c = guild.channels.cache.find((x) => x.type === 0 && x.name === DCH);
    if (c) return c;
  }
  const guild = client.guilds.cache.first();
  if (!guild) return null;
  return guild.channels.create({ name: DCH, type: 0, topic: 'Sauvegarde automatique du bot. Ne pas supprimer.', permissionOverwrites: [{ id: guild.id, deny: ['ViewChannel'] }] }).catch(() => null);
}

async function initDiscord(client) {
  if (!useDiscord()) { dready = true; return; }
  dclient = client;
  try {
    dchan = await findDataChannel(client);
    if (!dchan) { console.warn('Salon de sauvegarde introuvable/impossible à créer.'); return; }
    const msgs = await dchan.messages.fetch({ limit: 20 });
    const mine = [...msgs.values()].filter((m) => m.author.id === client.user.id && m.attachments.some((a) => a.name === 'db.json'));
    mine.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
    dlast = mine.map((m) => m.id);
    if (mine[0]) {
      const att = mine[0].attachments.find((a) => a.name === 'db.json');
      const r = await fetch(att.url);
      const txt = await r.text();
      if (txt.trim().length > 2) { Object.assign(db, JSON.parse(txt)); console.log('Données chargées depuis Discord.'); }
    }
    dready = true; // on n'écrase la sauvegarde qu'après une lecture réussie
  } catch (e) { console.error('Lecture sauvegarde Discord échouée :', e.message); }
}

async function pushDiscord() {
  if (!dready || !dchan) return;
  try {
    const m = await dchan.send({ content: new Date().toISOString(), files: [{ attachment: Buffer.from(JSON.stringify(db)), name: 'db.json' }] });
    const old = dlast; dlast = [m.id];
    for (const id of old) dchan.messages.delete(id).catch(() => {});
  } catch (e) { console.error('Sauvegarde Discord échouée :', e.message); }
}

let timer = null, gtimer = null;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {}
  }, 300);
  clearTimeout(gtimer);
  gtimer = setTimeout(() => (useDiscord() ? pushDiscord() : pushGist()), 5000);
}
const flush = async () => { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {} await (useDiscord() ? pushDiscord() : pushGist()); };

const defaults = () => ({
  owners: [], protectedRoles: [], logs: null,
  logTypes: { mod: true, members: true, messages: true, tickets: true, protect: true, jail: true, keys: true },
  protect: { spam: false, invites: false, links: false, mentions: false, raid: false },
  perms: {}, rankRoles: [], style: 'v2',
  welcome: { on: false, channel: null, message: 'Welcome {user} to **{server}**!' },
  autorole: [], fastping: [], verifyRole: null, verifyRoles: [], verifyRemove: [],
  verify: { title: 'Verification', message: 'Click the button to access the server.', image: null, label: 'Verify' },
  keys: { list: [], adminRoles: [], rewardRole: null, rewardRoles: [], category: null, panel: { title: 'Key validation', message: 'Enter your key with **Validate my key**: it is validated instantly. Click **View my key** to see your keys.', image: null } },
  xp: { on: false, rate: 15, cooldown: 60, channel: null, message: 'GG {user}, you reached level {level}!', rewards: {} },
  jail: { on: false, guilds: [], role: null, auto: true },
  vocal: { channel: null, category: null, name: "{user}'s voice", stay: null },
  rolepanel: { mode: 'buttons', exclusive: false, roles: [], title: 'Choose your roles', message: 'Click to get or remove a role.', image: null },
  avis: { channel: null, title: 'Your opinion matters', message: 'Click the button to leave a review. It will be posted live.', image: null, count: 0, sum: 0 },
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

module.exports = { db, g, save, init, initDiscord, flush };

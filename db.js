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

let timer = null, gtimer = null;
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {}
  }, 300);
  if (GIST && GH) { clearTimeout(gtimer); gtimer = setTimeout(pushGist, 5000); }
}
const flush = async () => { try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 2)); } catch {} await pushGist(); };

const defaults = () => ({
  owners: [], protectedRoles: [], logs: null,
  logTypes: { mod: true, members: true, messages: true, tickets: true, protect: true, jail: true, keys: true },
  protect: { spam: false, invites: false, links: false, mentions: false, raid: false },
  perms: {}, rankRoles: [], style: 'v2', msgStyle: 'embed', trap: { channel: null },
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

module.exports = { db, g, save, init, flush };

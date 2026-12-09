const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'db.json');

const db = { guilds: {}, bot: { status: '+help', stream: false, url: 'https://twitch.tv/discord' }, tempbans: [], giveaways: [], xp: {}, jailed: {}, warns: {}, vc: {} };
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
  perms: {}, rankRoles: [], style: 'v2',
  welcome: { on: false, channel: null, message: 'Bienvenue {user} sur **{server}** !' },
  autorole: [], fastping: [], verifyRole: null, verifyRoles: [], verifyRemove: [],
  verify: { title: 'Vérification', message: 'Clique sur le bouton pour accéder au serveur.', image: null, label: 'Se vérifier' },
  keys: { list: [], adminRoles: [], rewardRole: null, rewardRoles: [], category: null, panel: { title: 'Validation de key', message: 'Entre ta key avec **Valider ma key** : elle est validée tout de suite. Clique sur **Voir ma key** pour consulter tes keys.', image: null } },
  xp: { on: false, rate: 15, cooldown: 60, channel: null, message: 'GG {user}, tu passes niveau {level} !', rewards: {} },
  jail: { on: false, guilds: [], role: null, auto: true },
  vocal: { channel: null, category: null, name: 'Vocal de {user}' },
  rolepanel: { mode: 'buttons', exclusive: false, roles: [], title: 'Choisis tes rôles', message: 'Clique pour obtenir ou retirer un rôle.', image: null },
  avis: { channel: null, title: 'Ton avis compte', message: 'Clique sur le bouton pour laisser un avis. Il sera publié en direct.', image: null, count: 0, sum: 0 },
  ticket: { types: {}, mode: 'buttons', title: 'Support', message: 'Clique ci-dessous pour ouvrir un ticket.', image: null, category: null, staffRole: null, options: ['Support'], dm: false }
});

function g(id) {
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

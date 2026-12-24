const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config.json');
const { db, save } = require('./db');
const { log } = require('./logs');
const { isOwner } = require('./perms');
const mj = require('./mjail');
const invites = require('./invites');

const GID = config.dashGuild || config.dataGuild;
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
let fails = 0;
setInterval(() => { fails = 0; }, 60000).unref();

async function state(guild) {
  const names = {};
  const name = async (id) => { if (id && !names[id]) names[id] = (await guild.client.users.fetch(id).catch(() => null))?.tag || id; };
  const inv = await guild.invites.fetch().catch(() => null);
  const list = inv ? inv.map((v) => ({ code: v.code, by: v.inviterId, uses: v.uses, channel: v.channel?.name, created: v.createdTimestamp })) : [];
  const joins = invites.joins(GID).slice(-1000).reverse();
  const jailed = Object.entries(mj.list(GID)).map(([id, d]) => ({ id, by: d.by, reason: d.reason, at: d.at }));
  const bl = db.blacklist || [];
  for (const id of new Set([...list.map((x) => x.by), ...joins.map((x) => x.inviter), ...jailed.map((x) => x.id), ...bl])) await name(id);
  return { server: guild.name, members: guild.memberCount, canSeeInvites: !!inv, invites: list, joins, jailed, blacklist: bl, names, logs: [...(db.history?.[GID] || [])].reverse() };
}

async function discordAudit(guild) {
  const a = await guild.fetchAuditLogs({ limit: 100 });
  return a.entries.map((e) => ({ at: e.createdTimestamp, type: 'discord', text: `Action ${e.actionType} ${e.targetType} (${e.action}) par ${e.executor?.tag || e.executorId} sur ${e.targetId || '?'} ${e.reason || ''}` }));
}

async function act(guild, { action, id, reason }) {
  const why = String(reason || 'Depuis le dashboard').slice(0, 300);
  if (action === 'delinvite') {
    const v = (await guild.invites.fetch()).get(String(id));
    if (!v) return 'Invitation introuvable.';
    await v.delete();
    log(guild, `**Invitation supprimée** : ${v.code} (dashboard)`);
    return 'Invitation supprimée.';
  }
  if (!/^\d{17,20}$/.test(id)) return 'ID Discord invalide.';
  if (action === 'jail') return mj.jail(guild, id, 'dashboard', why);
  if (action === 'unjail') return mj.unjail(guild, id, 'dashboard');
  if (isOwner(guild, id) && ['ban', 'kick', 'block'].includes(action)) return 'Impossible sur un owner.';
  if (action === 'block' || action === 'unblock') {
    db.blacklist = (db.blacklist || []).filter((x) => x !== id);
    if (action === 'block') db.blacklist.push(id);
    save();
  } else if (action === 'ban') await guild.members.ban(id, { reason: why });
  else if (action === 'unban') await guild.members.unban(id);
  else if (action === 'kick') await guild.members.kick(id, why);
  else return 'Action inconnue.';
  log(guild, `**Dashboard** : ${action} sur <@${id}> (${id})\nMotif : ${why}`);
  return 'Fait.';
}

function start(client, password) {
  const port = process.env.PORT || 3000;
  http.createServer(async (req, res) => {
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
    try {
      const url = req.url.split('?')[0];
      if (url === '/') return send(200, fs.readFileSync(path.join(__dirname, 'dash.html')), 'text/html');
      if (!url.startsWith('/api/')) return send(200, 'ok', 'text/plain');
      if (!password) return send(403, { error: 'Définis DASH_PASSWORD pour activer le dashboard.' });
      if (fails > 10) return send(429, { error: 'Trop d’essais, attends une minute.' });
      if (!crypto.timingSafeEqual(hash(req.headers['x-pass'] || ''), hash(encodeURIComponent(password)))) { fails++; return send(401, { error: 'Mot de passe incorrect.' }); }
      const guild = client.guilds.cache.get(GID);
      if (!guild) return send(503, { error: 'Le bot n’est pas prêt ou pas sur le serveur.' });
      if (url === '/api/state') return send(200, await state(guild));
      if (url === '/api/audit') return send(200, await discordAudit(guild));
      if (url === '/api/action' && req.method === 'POST') {
        let body = '';
        for await (const c of req) { body += c; if (body.length > 2000) return send(413, { error: 'Trop long.' }); }
        return send(200, { message: await act(guild, JSON.parse(body)) });
      }
      send(404, { error: 'Introuvable.' });
    } catch (e) { send(500, { error: e.message }); }
  }).listen(port, () => console.log(`Dashboard sur le port ${port}`));
}
module.exports = { start };

// XP, messages et temps en vocal + classements en direct sur le GIF (les bots ne comptent jamais)
const fs = require('fs');
const path = require('path');
const { db, g, save } = require('./db');
const { card, msg, info, styled, color } = require('./ui');
const { EmbedBuilder } = require('discord.js');

const need = (l) => 5 * l * l + 50 * l + 100;
function levelOf(xp) {
  let l = 0, rem = xp;
  while (rem >= need(l)) { rem -= need(l); l++; }
  return { level: l, into: rem, next: need(l) };
}
const users = (gid) => ((db.xp ||= {})[gid] ||= {});
const user = (gid, id) => (users(gid)[id] ||= { xp: 0 });

// ---------- Messages et XP ----------
const cooldown = new Map();
async function onMessage(m) {
  if (m.author.bot) return;
  const gc = g(m.guild.id);
  const u = user(m.guild.id, m.author.id);
  u.msgs = (u.msgs || 0) + 1;
  save();
  const key = `${m.guild.id}:${m.author.id}`, now = Date.now();
  if (!gc.xp.on || now - (cooldown.get(key) || 0) < gc.xp.cooldown * 1000) return;
  cooldown.set(key, now);
  const before = levelOf(u.xp).level;
  u.xp += Math.max(1, Math.round(gc.xp.rate * (0.8 + Math.random() * 0.4)));
  const after = levelOf(u.xp).level;
  if (after <= before) return;
  if (m.member) {
    for (const [lvl, roleId] of Object.entries(gc.xp.rewards)) {
      if (after >= Number(lvl) && m.guild.roles.cache.has(roleId) && !m.member.roles.cache.has(roleId)) await m.member.roles.add(roleId).catch(() => {});
    }
  }
  const ch = (gc.xp.channel && m.guild.channels.cache.get(gc.xp.channel)) || m.channel;
  ch.send(styled(gc.xp.message.replace(/{user}/g, `${m.author}`).replace(/{level}/g, after), gc.style, `${m.author}`)).catch(() => {});
}

// ---------- Vocal ----------
const sessions = new Map(); // "serveur:membre" -> début (ms)
const counts = (state) => !!state.channelId && state.channelId !== state.guild.afkChannelId && !!state.member && !state.member.user.bot;
const running = (gid, id) => { const t = sessions.get(`${gid}:${id}`); return t ? Date.now() - t : 0; };

function stop(gid, id) {
  const ms = running(gid, id);
  if (!sessions.delete(`${gid}:${id}`)) return;
  const u = user(gid, id);
  u.voice = (u.voice || 0) + ms;
  save();
}
function onVoice(oldState, newState) {
  const gid = newState.guild.id, id = newState.id;
  if (!counts(newState)) return stop(gid, id);
  if (!sessions.has(`${gid}:${id}`)) sessions.set(`${gid}:${id}`, Date.now());
}
// Enregistre le temps des personnes encore en vocal (chaque minute et à l'arrêt du bot)
function flushVoice() {
  for (const key of [...sessions.keys()]) {
    const [gid, id] = key.split(':');
    stop(gid, id);
    sessions.set(key, Date.now());
  }
}

// ---------- Classements ----------
const duration = (ms) => { const m = Math.floor(ms / 60000); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const BOARDS = {
  classement: { title: 'CLASSEMENT DES NIVEAUX', value: (u) => u.xp || 0, text: (v) => `Niv. ${levelOf(v).level}  ·  ${v} XP` },
  classement2: { title: 'CLASSEMENT DES MESSAGES', value: (u) => u.msgs || 0, text: (v) => `${v} messages` },
  classement3: { title: 'CLASSEMENT VOCAL', value: (u, gid, id) => (u.voice || 0) + running(gid, id), text: duration }
};

async function rows(guild, type) {
  const b = BOARDS[type];
  const sorted = Object.entries(users(guild.id)).map(([id, u]) => [id, b.value(u, guild.id, id)]).filter((x) => x[1] > 0).sort((x, y) => y[1] - x[1]);
  const out = [];
  for (const [id, v] of sorted) {
    if (out.length === 10) break;
    const mem = guild.members.cache.get(id) || (await guild.members.fetch(id).catch(() => null));
    if (mem && !mem.user.bot) out.push([mem.displayName, b.text(v)]);
  }
  return out;
}

let frames = null;
async function render(title, list) {
  const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
  const { GIFEncoder, quantize, applyPalette } = require('gifenc');
  if (!frames) {
    GlobalFonts.registerFromPath(path.join(__dirname, 'assets', 'DejaVuSans-Bold.ttf'), 'Classement');
    const dir = path.join(__dirname, 'assets', 'fond');
    frames = await Promise.all(fs.readdirSync(dir).sort().map((f) => loadImage(path.join(dir, f))));
  }
  const W = 498, H = 278;

  // le texte est dessiné une seule fois, puis posé sur chaque image du GIF
  const layer = createCanvas(W, H), x = layer.getContext('2d');
  x.fillStyle = 'rgba(0,0,0,0.58)';
  x.fillRect(8, 6, W - 16, H - 12);
  x.textBaseline = 'middle';
  x.textAlign = 'center';
  x.fillStyle = '#ffd86b';
  x.font = '17px Classement';
  x.fillText(title, W / 2, 24);
  x.font = '13px Classement';
  const fit = (s, max) => { let t = [...s]; while (t.length > 1 && x.measureText(t.join('')).width > max) t.pop(); return t.join(''); };
  list.forEach(([name, value], k) => {
    const y = 48 + k * 22.4;
    x.fillStyle = ['#ffd700', '#d9d9d9', '#e59a5a'][k] || '#ffffff';
    x.textAlign = 'left';
    x.fillText(`${k + 1}.`, 20, y);
    x.fillText(fit(name, 260), 52, y);
    x.textAlign = 'right';
    x.fillText(value, W - 20, y);
  });
  if (!list.length) { x.fillStyle = '#ffffff'; x.fillText('Personne pour le moment', W / 2, H / 2); }

  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  const gif = GIFEncoder();
  let palette = null;
  for (const frame of frames) {
    ctx.drawImage(frame, 0, 0, W, H);
    ctx.drawImage(layer, 0, 0);
    const data = ctx.getImageData(0, 0, W, H).data;
    palette ||= quantize(data, 256);
    gif.writeFrame(applyPalette(data, palette), W, H, { palette, delay: 50 });
    await new Promise((r) => setImmediate(r)); // laisse le bot répondre pendant le dessin
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

async function payload(type, list) {
  const name = `${type}.gif`;
  return {
    embeds: [new EmbedBuilder().setColor(color).setImage(`attachment://${name}`).setFooter({ text: 'Mis à jour automatiquement' })],
    files: [{ attachment: await render(BOARDS[type].title, list), name }]
  };
}

const boards = () => (db.boards ||= {}); // "salon:type" -> { guild, channel, type, id, sig }
async function send(m, type) {
  if (type === 'classement' && !g(m.guild.id).xp.on) return m.reply(info('Le système de niveaux est désactivé (`+panel`, page Niveaux).'));
  const list = await rows(m.guild, type);
  const sent = await m.channel.send(await payload(type, list));
  const key = `${m.channel.id}:${type}`, old = boards()[key];
  if (old) m.channel.messages.delete(old.id).catch(() => {});
  boards()[key] = { guild: m.guild.id, channel: m.channel.id, type, id: sent.id, sig: JSON.stringify(list) };
  save();
}

// Toutes les 5 s : le message n'est redessiné que si le classement a changé
let refreshing = false;
async function refresh(client) {
  if (refreshing) return;
  refreshing = true;
  try {
    for (const [key, b] of Object.entries(boards())) {
      try {
        const guild = client.guilds.cache.get(b.guild);
        const ch = guild?.channels.cache.get(b.channel);
        if (!ch) continue;
        const list = await rows(guild, b.type);
        const sig = JSON.stringify(list);
        if (sig === b.sig) continue;
        const message = await ch.messages.fetch(b.id);
        await message.edit({ ...(await payload(b.type, list)), attachments: [] });
        b.sig = sig;
        save();
      } catch (e) {
        if (e.code === 10008) { delete boards()[key]; save(); } // message supprimé
        else console.error('Classement :', e.message);
      }
    }
  } finally { refreshing = false; }
}

function start(client) {
  for (const guild of client.guilds.cache.values()) for (const state of guild.voiceStates.cache.values()) onVoice(state, state);
  setInterval(() => refresh(client).catch(() => {}), 5000);
  setInterval(flushVoice, 60000);
}

async function run(m, cmd) {
  if (BOARDS[cmd]) return send(m, cmd);
  const t = m.mentions.users.first() || m.author;
  const data = users(m.guild.id)[t.id] || { xp: 0 };
  const l = levelOf(data.xp || 0);
  const n = Math.round((l.into / l.next) * 10);
  return m.reply(msg(card({
    title: `Niveau de ${t.username}`,
    body: `**Niveau** : ${l.level}\n**XP** : ${l.into} / ${l.next}\n${'▰'.repeat(n)}${'▱'.repeat(10 - n)}\n**Messages** : ${data.msgs || 0}\n**Vocal** : ${duration((data.voice || 0) + running(m.guild.id, t.id))}`
  })));
}

module.exports = { onMessage, onVoice, flushVoice, start, run, render };

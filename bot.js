const { ActivityType } = require('discord.js');
const { db } = require('./db');

let client = null;
let idx = 0;

const TYPES = {
  playing: ['Joue à', ActivityType.Playing],
  watching: ['Regarde', ActivityType.Watching],
  listening: ['Écoute', ActivityType.Listening],
  competing: ['Participe à', ActivityType.Competing],
  streaming: ['Stream', ActivityType.Streaming],
  custom: ['Statut perso', ActivityType.Custom]
};

function cfg() {
  const b = db.bot;
  if (!TYPES[b.type]) b.type = b.stream ? 'streaming' : 'playing';
  b.presence = b.presence || 'online';
  b.mode = b.mode || 'on';
  b.texts = b.texts || [];
  b.rotate = !!b.rotate;
  b.status = b.status || '+help';
  b.url = b.url || 'https://twitch.tv/discord';
  return b;
}

function apply() {
  if (!client || !client.user) return;
  const b = cfg();
  if (b.mode === 'off') { client.user.setPresence({ status: 'invisible', activities: [] }); return; }
  if (b.mode === 'maintenance') { client.user.setPresence({ status: 'dnd', activities: [{ name: 'Maintenance', type: ActivityType.Playing }] }); return; }
  const text = b.rotate && b.texts.length ? b.texts[idx % b.texts.length] : b.status;
  const type = TYPES[b.type][1];
  let act;
  if (b.type === 'streaming') act = { name: text, type, url: b.url };
  else if (b.type === 'custom') act = { name: 'Statut', state: text, type };
  else act = { name: text, type };
  client.user.setPresence({ status: b.presence, activities: [act] });
}

function start() {
  setInterval(() => {
    const b = cfg();
    if (b.rotate && b.texts.length > 1 && b.mode === 'on') { idx++; apply(); }
  }, 30000);
}

const setClient = (c) => { client = c; };
module.exports = { setClient, applyPresence: apply, start, cfg, TYPES };

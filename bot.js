const { ActivityType } = require('discord.js');
const { db } = require('./db');
let client = null;
const setClient = (c) => { client = c; };
function applyPresence() {
  if (!client || !client.user) return;
  const b = db.bot;
  client.user.setPresence({
    activities: [b.stream ? { name: b.status, type: ActivityType.Streaming, url: b.url } : { name: b.status, type: ActivityType.Playing }],
    status: 'online'
  });
}
module.exports = { setClient, applyPresence };

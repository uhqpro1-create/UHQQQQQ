const { AttachmentBuilder } = require('discord.js');
const { g } = require('./db');
const { info } = require('./ui');

const target = (guild, type) => {
  const gc = g(guild.id);
  if (gc.logTypes[type] === false) return null;
  const ch = gc.logs && guild.channels.cache.get(gc.logs);
  return ch && ch.isTextBased() ? ch : null;
};

async function log(guild, text, type = 'mod') {
  const ch = target(guild, type);
  if (ch) await ch.send(info(text)).catch(() => {});
}
async function logFile(guild, type, name, text) {
  const ch = target(guild, type);
  if (ch) await ch.send({ files: [new AttachmentBuilder(Buffer.from(text || 'Aucun message.', 'utf8'), { name })] }).catch(() => {});
}
module.exports = { log, logFile };

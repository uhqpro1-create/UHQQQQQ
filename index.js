const { Client, GatewayIntentBits, Partials, Events } = require('discord.js');
const http = require('http');
const config = require('./config.json');
const { g, init, flush } = require('./src/db');
const { styled } = require('./src/ui');
const { check } = require('./src/protect');
const commands = require('./src/commands');
const panel = require('./src/panel');
const tickets = require('./src/tickets');
const bot = require('./src/bot');
const extras = require('./src/extras');
const giveaway = require('./src/giveaway');
const xp = require('./src/xp');
const jail = require('./src/jail');
const { log } = require('./src/logs');

let local = {};
try { local = require('./config.local.json'); } catch {}
const TOKEN = process.env.TOKEN || local.token;
if (!TOKEN) { console.error('Aucun token : définis la variable TOKEN (Render) ou crée config.local.json.'); process.exit(1); }
const PREFIX = config.prefix || '+';

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.Channel]
});
bot.setClient(client);

client.once(Events.ClientReady, () => {
  console.log(`Connecté : ${client.user.tag} (${client.guilds.cache.size} serveur(s))`);
  bot.applyPresence();
  commands.restoreTempbans(client);
  giveaway.restore(client);
  jail.start(client);
});

client.on(Events.MessageCreate, async (m) => {
  if (m.author.bot || !m.guild) return;
  if (!m.member) await m.guild.members.fetch(m.author.id).catch(() => {});
  if (await check(m)) return;
  if (!m.content.startsWith(PREFIX)) { xp.onMessage(m).catch(() => {}); return; }
  const raw = m.content.slice(PREFIX.length);
  const cmd = raw.split(/\s+/)[0].toLowerCase();
  const args = raw.slice(cmd.length).replace(/^ /, '');
  try { await commands.run(m, cmd, args); }
  catch (e) { console.error(e); m.reply('Une erreur est survenue (vérifie mes permissions).').catch(() => {}); }
});

client.on(Events.GuildMemberAdd, async (member) => {
  jail.onJoin(client, member).catch(() => {});
  const gc = g(member.guild.id);
  // Fast ping : mention puis suppression quasi instantanée
  for (const cid of gc.fastping) {
    const c = member.guild.channels.cache.get(cid);
    if (c && c.isTextBased()) c.send({ content: `${member}`, allowedMentions: { users: [member.id] } }).then((x) => setTimeout(() => x.delete().catch(() => {}), 300)).catch(() => {});
  }
  for (const r of gc.autorole) if (member.guild.roles.cache.has(r)) await member.roles.add(r).catch(() => {});
  log(member.guild, `**Arrivée** : ${member} (${member.user.tag})`, 'members');
  if (!gc.welcome.on || !gc.welcome.channel) return;
  const ch = member.guild.channels.cache.get(gc.welcome.channel);
  if (ch) ch.send(styled(extras.welcomeText(member), gc.style, `${member}`)).catch(() => {});
});

client.on(Events.GuildMemberRemove, (member) => {
  jail.onLeave(client, member).catch(() => {});
  log(member.guild, `**Départ** : ${member.user.tag} (${member.id})`, 'members');
});
client.on(Events.GuildBanAdd, (ban) => log(ban.guild, `**Banni** : ${ban.user.tag} (${ban.user.id})`, 'members'));
client.on(Events.MessageUpdate, (a, b) => {
  if (!a.guild || !a.author || a.author.bot || !a.content || a.content === b.content) return;
  log(a.guild, `**Message modifié** de ${a.author} dans ${a.channel}\nAvant : ${a.content.slice(0, 700)}\nAprès : ${(b.content || '').slice(0, 700)}`, 'messages');
});
client.on(Events.MessageDelete, (m) => {
  if (!m.guild || !m.author || m.author.bot || !m.content) return;
  log(m.guild, `**Message supprimé** de ${m.author} dans ${m.channel}\n${m.content.slice(0, 1000)}`, 'messages');
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (await panel.handle(i)) return;
    if (await tickets.handle(i)) return;
    if (await extras.handle(i)) return;
    if (i.isButton() && (await commands.handle(i))) return;
  } catch (e) {
    console.error(e);
    const p = { content: 'Erreur (vérifie mes permissions).', flags: 64 };
    if (i.deferred || i.replied) i.followUp(p).catch(() => {}); else i.reply(p).catch(() => {});
  }
});

process.on('unhandledRejection', (e) => console.error(e));
// Render : petit serveur HTTP + auto-ping pour éviter la mise en veille
if (process.env.PORT) http.createServer((_, r) => r.end('ok')).listen(process.env.PORT);
if (process.env.RENDER_EXTERNAL_URL) setInterval(() => fetch(process.env.RENDER_EXTERNAL_URL).catch(() => {}), 10 * 60 * 1000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await flush(); process.exit(0); });

init().then(() => client.login(TOKEN));

const { StringSelectMenuBuilder, PermissionFlagsBits: P } = require('discord.js');
const { g } = require('./db');
const { card, msg, row, btn, EPH } = require('./ui');

// Un rôle de panel ne doit jamais donner de pouvoirs de modération
const DANGER = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ModerateMembers, P.MentionEveryone, P.ManageWebhooks, P.ManageMessages];
const isSafe = (role) => !!role && !role.managed && role.id !== role.guild.id && !DANGER.some((p) => role.permissions.has(p));

function view(guild) {
  const rp = g(guild.id).rolepanel;
  const roles = rp.roles.map((id) => guild.roles.cache.get(id)).filter(isSafe).slice(0, 25);
  if (!roles.length) return null;
  let rows;
  if (rp.mode === 'menu') {
    const s = new StringSelectMenuBuilder().setCustomId('rp:menu').setPlaceholder('Choisis tes rôles')
      .setMinValues(0).setMaxValues(rp.exclusive ? 1 : roles.length)
      .addOptions(roles.map((r) => ({ label: r.name.slice(0, 100), value: r.id })));
    rows = [row(s)];
  } else {
    rows = [];
    for (let k = 0; k < roles.length; k += 5) rows.push(row(...roles.slice(k, k + 5).map((r) => btn(`rp:b:${r.id}`, r.name.slice(0, 80)))));
  }
  return msg(card({ title: rp.title, body: rp.message, image: rp.image, rows }));
}

const send = (channel) => {
  const v = view(channel.guild);
  return v ? channel.send(v).then(() => true).catch(() => false) : Promise.resolve(false);
};

async function handle(i) {
  const id = i.customId;
  if (!id.startsWith('rp:') || !i.guild) return false;
  const rp = g(i.guild.id).rolepanel;
  await i.deferReply({ flags: EPH });
  try {
    if (i.isButton()) {
      const role = i.guild.roles.cache.get(id.split(':')[2]);
      if (!isSafe(role) || !rp.roles.includes(role.id)) return void (await i.editReply({ content: 'Ce rôle n’est plus disponible.' }), true);
      const has = i.member.roles.cache.has(role.id);
      if (!has && rp.exclusive) {
        const others = rp.roles.filter((r) => r !== role.id && i.member.roles.cache.has(r));
        if (others.length) await i.member.roles.remove(others);
      }
      await (has ? i.member.roles.remove(role.id) : i.member.roles.add(role.id));
      await i.editReply({ content: `Rôle **${role.name}** ${has ? 'retiré' : 'ajouté'}.` });
    } else if (i.isStringSelectMenu()) {
      const all = i.component.options.map((o) => o.value);
      const chosen = i.values.filter((r) => rp.roles.includes(r) && isSafe(i.guild.roles.cache.get(r)));
      const remove = all.filter((r) => !chosen.includes(r) && i.member.roles.cache.has(r));
      const add = chosen.filter((r) => !i.member.roles.cache.has(r));
      if (remove.length) await i.member.roles.remove(remove);
      if (add.length) await i.member.roles.add(add);
      await i.editReply({ content: 'Tes rôles sont à jour.' });
    }
  } catch {
    await i.editReply({ content: 'Impossible de changer tes rôles (mon rôle est-il trop bas ?).' }).catch(() => {});
  }
  return true;
}

module.exports = { view, send, handle, isSafe };

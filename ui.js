const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, MessageFlags,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MediaGalleryBuilder, MediaGalleryItemBuilder, EmbedBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');
const config = require('./config.json');

const color = parseInt((config.color || '#2b2d31').replace('#', ''), 16);
const footer = config.footer || '';
const V2 = MessageFlags.IsComponentsV2;
const EPH = MessageFlags.Ephemeral;
const NOPING = { parse: [] };

function card({ title, body, rows = [], image = null }) {
  const c = new ContainerBuilder().setAccentColor(color);
  const text = title ? `## ${title}\n${body || ''}` : (body || '\u200b');
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(text.slice(0, 3900)));
  if (image) c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(image)));
  if (rows.length) {
    c.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
    for (const r of rows) c.addActionRowComponents(r);
  }
  if (footer) {
    c.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
    c.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer}`));
  }
  return c;
}

const msg = (container, extra = 0) => ({ components: [container], flags: V2 | extra, allowedMentions: NOPING });
const info = (text, extra = 0) => msg(card({ body: text }), extra);

const row = (...comps) => new ActionRowBuilder().addComponents(...comps);
function btn(id, label, style = ButtonStyle.Secondary, emoji = null) {
  const b = new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
  if (emoji) { try { b.setEmoji(emoji); } catch {} }
  return b;
}

function modal(id, title, fields) {
  const m = new ModalBuilder().setCustomId(id).setTitle(title);
  for (const f of fields) {
    const t = new TextInputBuilder().setCustomId(f.id).setLabel(f.label.slice(0, 45))
      .setStyle(f.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(!!f.required).setMaxLength(f.max || 1000);
    if (f.value) t.setValue(String(f.value).slice(0, f.max || 1000));
    m.addComponents(new ActionRowBuilder().addComponents(t));
  }
  return m;
}

// Message selon le style choisi : v2 | embed | plain
function styled(text, style, ping) {
  const allowed = ping ? { parse: ['users'] } : NOPING;
  if (style === 'plain') return { content: text.slice(0, 2000), allowedMentions: allowed };
  if (style === 'embed') {
    return {
      content: ping || undefined,
      embeds: [(() => { const e = new EmbedBuilder().setColor(color).setDescription(text.slice(0, 4000)); if (footer) e.setFooter({ text: footer }); return e; })()],
      allowedMentions: allowed
    };
  }
  return { ...msg(card({ body: text })), allowedMentions: allowed };
}

const del = (m, ms = 6000) => setTimeout(() => m.delete().catch(() => {}), ms);

module.exports = { card, msg, info, row, btn, modal, styled, del, V2, EPH, color, footer, NOPING };

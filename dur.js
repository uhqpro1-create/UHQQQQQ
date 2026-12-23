// Durées : 30s, 10m, 2h, 1d (ou 1j), 1w, perm
const UNIT = { s: 1000, m: 60000, h: 3600000, d: 86400000, j: 86400000, w: 604800000 };
const MAX_MUTE = 28 * UNIT.d; // limite imposée par Discord

// Renvoie la durée en ms, 0 = permanent, null = invalide. Un nombre seul = minutes.
function parse(text) {
  const t = String(text || '').trim().toLowerCase();
  if (/^(0|perm|permanent|def)$/.test(t)) return 0;
  const x = t.match(/^(\d{1,6})\s*([smhdjw])?$/);
  if (!x) return null;
  const ms = Number(x[1]) * UNIT[x[2] || 'm'];
  return ms > 0 && ms <= 3650 * UNIT.d ? ms : null;
}

function format(ms) {
  if (!ms) return 'permanent';
  for (const [u, v] of [['w', UNIT.w], ['d', UNIT.d], ['h', UNIT.h], ['m', UNIT.m]]) if (ms % v === 0) return `${ms / v}${u}`;
  return `${Math.round(ms / 1000)}s`;
}

module.exports = { parse, format, MAX_MUTE };

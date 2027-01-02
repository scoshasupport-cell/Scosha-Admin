const E164 = /^\+[1-9]\d{7,14}$/;

export function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

export function normalizeInternational(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const digits = digitsOnly(raw);
  if (!digits) return '';
  const withPlus = raw.startsWith('+') ? `+${digits}` : `+${digits}`;
  return E164.test(withPlus) ? withPlus : '';
}

export function isInternationalPhone(value) {
  return Boolean(normalizeInternational(value));
}

export function toPairingNumber(value) {
  const normalized = normalizeInternational(value);
  return normalized ? normalized.slice(1) : '';
}

export function toUserJid(value) {
  const digits = toPairingNumber(value);
  return digits ? `${digits}@s.whatsapp.net` : '';
}

export function jidToNumber(jid) {
  if (!jid) return null;
  const user = String(jid).split('@')[0].split(':')[0];
  const digits = digitsOnly(user);
  return digits ? `+${digits}` : null;
}

export { E164 };

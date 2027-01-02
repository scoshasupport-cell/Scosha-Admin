const E164 = /^\+[1-9]\d{7,14}$/;

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizeInternational(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const digits = digitsOnly(raw);
  if (!digits) return '';
  const withPlus = `+${digits}`;
  return E164.test(withPlus) ? withPlus : '';
}

function isInternationalPhone(value) {
  return Boolean(normalizeInternational(value));
}

module.exports = {
  E164,
  digitsOnly,
  normalizeInternational,
  isInternationalPhone,
};

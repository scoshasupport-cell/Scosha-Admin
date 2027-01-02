/**
 * IANA timezone helpers. Dates stay stored in UTC; these only validate
 * and resolve the store display zone.
 */

const DEFAULT_TIMEZONE = 'UTC';

function isValidIanaTimeZone(value) {
  if (typeof value !== 'string') return false;
  const timeZone = value.trim();
  if (!timeZone) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function resolveTimeZone(value, fallback = DEFAULT_TIMEZONE) {
  if (isValidIanaTimeZone(value)) return String(value).trim();
  if (isValidIanaTimeZone(fallback)) return String(fallback).trim();
  return DEFAULT_TIMEZONE;
}

module.exports = {
  DEFAULT_TIMEZONE,
  isValidIanaTimeZone,
  resolveTimeZone,
};

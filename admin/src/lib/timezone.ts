import { api } from '@/lib/api';
import type { ApiResponse, StoreSettings } from '@/types';

export const COMMON_TIMEZONES = [
  'Asia/Beirut',
  'Asia/Qatar',
  'Asia/Dubai',
  'Europe/London',
  'UTC',
] as const;

const FALLBACK_TIMEZONES = [
  ...COMMON_TIMEZONES,
  'Africa/Cairo',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'America/Chicago',
  'America/Los_Angeles',
  'America/New_York',
  'America/Sao_Paulo',
  'America/Toronto',
  'Asia/Amman',
  'Asia/Baghdad',
  'Asia/Bahrain',
  'Asia/Dhaka',
  'Asia/Hong_Kong',
  'Asia/Jakarta',
  'Asia/Jerusalem',
  'Asia/Karachi',
  'Asia/Kolkata',
  'Asia/Kuwait',
  'Asia/Muscat',
  'Asia/Riyadh',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'Europe/Berlin',
  'Europe/Istanbul',
  'Europe/Madrid',
  'Europe/Paris',
  'Europe/Rome',
  'Pacific/Auckland',
];

const DEFAULT_TIMEZONE = 'UTC';

let storeTimezone = DEFAULT_TIMEZONE;
let loadPromise: Promise<string> | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function isValidIanaTimeZone(value?: string | null) {
  if (!value || !value.trim()) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value.trim() });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimeZone(value?: string | null) {
  return isValidIanaTimeZone(value) ? String(value).trim() : DEFAULT_TIMEZONE;
}

export function getStoreTimezone() {
  return storeTimezone;
}

export function setStoreTimezone(value?: string | null) {
  const next = resolveTimeZone(value);
  if (next === storeTimezone) return storeTimezone;
  storeTimezone = next;
  emit();
  return storeTimezone;
}

export function subscribeStoreTimezone(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function loadStoreTimezone() {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const { data } = await api.get<ApiResponse<StoreSettings>>('/admin/settings');
      return setStoreTimezone(data.data?.timezone);
    } catch {
      return storeTimezone;
    }
  })();
  return loadPromise;
}

export function utcOffsetLabel(timeZone: string, date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'longOffset',
      hour: '2-digit',
    }).formatToParts(date);
    const raw = parts.find((part) => part.type === 'timeZoneName')?.value || 'GMT';
    if (raw === 'GMT' || raw === 'UTC') return 'UTC+00:00';
    const match = raw.match(/^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/);
    if (!match) return raw.replace(/^GMT/, 'UTC');
    return `UTC${match[1]}${match[2].padStart(2, '0')}:${match[3] || '00'}`;
  } catch {
    return 'UTC+00:00';
  }
}

export function formatTimezoneLabel(timeZone: string, date = new Date()) {
  return `${timeZone} (${utcOffsetLabel(timeZone, date)})`;
}

function supportedTimeZones() {
  try {
    const intl = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    const supported = intl.supportedValuesOf?.('timeZone');
    if (Array.isArray(supported) && supported.length) return supported;
  } catch {
    /* use fallback */
  }
  return FALLBACK_TIMEZONES;
}

export function listTimeZones(current?: string | null) {
  const seen = new Set<string>();
  const zones: string[] = [];

  const add = (zone: string) => {
    if (!zone || seen.has(zone) || !isValidIanaTimeZone(zone)) return;
    seen.add(zone);
    zones.push(zone);
  };

  COMMON_TIMEZONES.forEach(add);
  if (current) add(current);
  supportedTimeZones()
    .slice()
    .sort((a, b) => a.localeCompare(b))
    .forEach(add);

  return zones;
}

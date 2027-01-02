import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { parseISO, isValid } from 'date-fns';
import { getStoreTimezone } from '@/lib/timezone';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatCurrency(value?: number | null, currency = 'USD') {
  if (value == null || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);
}

function toValidDate(value?: string | Date | null) {
  if (!value) return null;
  const date = typeof value === 'string' ? parseISO(value) : value;
  return isValid(date) ? date : null;
}

function zonedPart(date: Date, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: getStoreTimezone(),
    ...options,
  }).format(date);
}

export function formatDate(value?: string | Date | null, pattern = 'MMM d, yyyy') {
  const date = toValidDate(value);
  if (!date) return '—';

  const day = zonedPart(date, { day: 'numeric' });
  const month = zonedPart(date, { month: 'short' });
  const year = zonedPart(date, { year: 'numeric' });
  const dateLabel = `${month} ${day}, ${year}`;

  if (pattern.includes('HH:mm')) {
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: getStoreTimezone(),
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
    return `${dateLabel} ${time}`;
  }

  return dateLabel;
}

export function formatDateTime(value?: string | Date | null) {
  return formatDate(value, 'MMM d, yyyy HH:mm');
}

export function formatStoreDateParts(value?: string | Date | null) {
  const date = toValidDate(value);
  if (!date) return { date: '—', time: '—' };
  const timeZone = getStoreTimezone();
  return {
    date: date.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      timeZone,
    }),
    time: date.toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
    }),
  };
}

export function getErrorMessage(error: unknown, fallback = 'Something went wrong') {
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const err = error as {
      response?: { data?: { message?: string; error?: string } };
      message?: string;
    };
    return err.response?.data?.message || err.response?.data?.error || err.message || fallback;
  }
  return fallback;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function idOf(value: unknown): string {
  if (value == null || value === '') return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    const obj = value as { id?: string | number; _id?: string | number };
    if (obj.id != null) return String(obj.id);
    if (obj._id != null) return String(obj._id);
  }
  return '';
}

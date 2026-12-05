'use strict';

const INDIA_LOCALE_ = 'en-IN';
const INDIA_ZONE_ = 'Asia/Kolkata';
const DATE_FORMATTERS_ = new Map();

function indiaDate_(date, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return date || '';
  const key = JSON.stringify(options);
  if (!DATE_FORMATTERS_.has(key))
    DATE_FORMATTERS_.set(
      key,
      new Intl.DateTimeFormat(INDIA_LOCALE_, { ...options, timeZone: INDIA_ZONE_ })
    );
  return DATE_FORMATTERS_.get(key).format(new Date(date + 'T12:00:00Z'));
}

function indiaTimestamp_(instant) {
  if (!instant) return '';
  const value = new Date(instant);
  return (
    value
      .toLocaleString(INDIA_LOCALE_, {
        timeZone: INDIA_ZONE_,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      })
      .replace(/\b(?:am|pm)\b/gi, (p) => p.toLowerCase())
      .replace(/[\u00a0\u202f]/g, ' ') + ' IST'
  );
}

function displayClock_(value) {
  if (!value) return '';
  const [h, m] = value.split(':');
  return (Number(h) % 12 || 12) + ':' + m + (Number(h) < 12 ? ' am' : ' pm');
}

// Parsing is separate from committing a partially typed value in the editor.
function readClock_(text) {
  const input = text.normalize('NFKC').trim().toLowerCase();
  if (!input) return '';
  if (input === 'noon' || input === 'midday') return '12:00';
  if (input === 'midnight') return '00:00';
  const suffix = input.match(/\s*([ap])\s*\.?\s*m?\.?$/);
  const digits = (suffix ? input.slice(0, suffix.index) : input).trim().replace(/o/g, '0');
  if (!/\d/.test(input)) return null;
  const parts =
    /^(\d{1,2})\s*[:.,h]\s*(\d{2})$/.exec(digits) ||
    /^(\d{1,2})\s+(\d{2})$/.exec(digits) ||
    /^(\d{1,2})(\d{2})$/.exec(digits) ||
    /^(\d{1,2})$/.exec(digits);
  if (!parts) return null;
  let hours = Number(parts[1]);
  const minutes = parts[2] || '00';
  if (Number(minutes) > 59 || hours > 23) return null;
  if (suffix) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (suffix[1] === 'p' ? 12 : 0);
  }
  return String(hours).padStart(2, '0') + ':' + minutes;
}

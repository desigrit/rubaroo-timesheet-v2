'use strict';

const INDIA_LOCALE_ = 'en-IN';
const INDIA_ZONE_ = 'Asia/Kolkata';

function indiaDate_(date, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return date || '';
  return new Date(date + 'T12:00:00Z').toLocaleDateString(INDIA_LOCALE_, {
    ...options,
    timeZone: INDIA_ZONE_
  });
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

// Firestore and historical entries share a 24-hour HH:mm value. The editor requires an
// explicit period so a half-typed evening entry can never be saved as a morning one.
function readClock_(text) {
  const input = text.trim();
  if (!input) return '';
  const match = /^(0?[1-9]|1[0-2])(?::([0-5]\d))?\s*([ap])\.?m\.?$/i.exec(input);
  if (!match) return null;
  const h = (Number(match[1]) % 12) + (match[3].toLowerCase() === 'p' ? 12 : 0);
  return String(h).padStart(2, '0') + ':' + (match[2] || '00');
}

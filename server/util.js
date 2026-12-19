'use strict';

/** YYYY-MM-DD in the server's local time zone (set TZ to the hospital's zone). */
function localDate(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  const toUtc = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((toUtc(b) - toUtc(a)) / 864e5);
}

function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

function toIso(s) {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function required(body, fields) {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || String(body[f]).trim() === '') {
      throw new HttpError(400, `Missing required field: ${f}`);
    }
  }
}

function oneOf(value, allowed, field) {
  if (value == null || value === '') return null;
  if (!allowed.includes(value)) throw new HttpError(400, `Invalid ${field}: ${value}`);
  return value;
}

const str = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());

module.exports = { localDate, addDays, daysBetween, isDate, toIso, HttpError, required, oneOf, str };

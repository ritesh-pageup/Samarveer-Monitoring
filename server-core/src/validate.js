import { badRequest } from './errors.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function str(obj, key, { required = false, max = 255 } = {}) {
  const v = obj?.[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw badRequest(`${key} is required`);
    return null;
  }
  if (typeof v !== 'string') throw badRequest(`${key} must be a string`);
  const t = v.trim();
  if (required && !t) throw badRequest(`${key} is required`);
  if (t.length > max) throw badRequest(`${key} cannot exceed ${max} characters`);
  return t || null;
}

export function uuid(obj, key, { required = false } = {}) {
  const v = str(obj, key, { required, max: 36 });
  if (v !== null && !UUID_RE.test(v)) throw badRequest(`${key} must be a valid UUID`);
  return v ? v.toLowerCase() : null;
}

export function isoDate(obj, key, { required = false } = {}) {
  const v = str(obj, key, { required, max: 40 });
  if (v === null) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw badRequest(`${key} must be an ISO-8601 datetime`);
  return d;
}

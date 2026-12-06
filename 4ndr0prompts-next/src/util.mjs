export const clone = value => structuredClone(value);

export function assert(condition, message, ErrorType = Error) {
  if (!condition) throw new ErrorType(message);
}

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function stableStringify(value) {
  const seen = new WeakSet();
  const normalize = input => {
    if (input === null || typeof input !== 'object') return input;
    if (seen.has(input)) throw new TypeError('Cannot hash a cyclic value');
    seen.add(input);
    let out;
    if (Array.isArray(input)) out = input.map(normalize);
    else {
      out = {};
      for (const key of Object.keys(input).sort()) {
        const v = input[key];
        if (v !== undefined && typeof v !== 'function') out[key] = normalize(v);
      }
    }
    seen.delete(input);
    return out;
  };
  return JSON.stringify(normalize(value));
}

export function fnv1a(value) {
  const text = String(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function stableId(prefix = 'id') {
  const bytes = new Uint8Array(12);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return `${prefix}_${[...bytes].map(x => x.toString(16).padStart(2, '0')).join('')}`;
}

export function deepMerge(parent, child) {
  if (!isRecord(parent) || !isRecord(child)) return clone(child === undefined ? parent : child);
  const out = clone(parent);
  for (const [key, value] of Object.entries(child)) {
    out[key] = isRecord(value) && isRecord(out[key]) ? deepMerge(out[key], value) : clone(value);
  }
  return out;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
}

export function textOf(record) {
  if (record == null) return '';
  if (typeof record === 'string') return record;
  return String(record.text ?? record.description ?? record.prompt ?? record.summary ?? record.label ?? record.title ?? record.name ?? '');
}

export function compactError(error) {
  return error instanceof Error ? error.message : String(error);
}

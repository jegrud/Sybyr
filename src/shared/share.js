// Selective, zero-server review sharing carried strictly in the URL #fragment.
// Browsers never send the #fragment to the server. Every decoded payload is
// treated as untrusted input with strict size and schema limits.

import { fromBase64Url, toBase64Url } from './envelope.js';

export const SHARE_PREFIX = '#share=';
export const MAX_SHARE_URL_CHARS = 4_096;
// Pre-decompression cap stops oversized URL fragments before allocating streams.
export const MAX_ENCODED_CHARS = 6_000;
// Streaming cap stops decompression bombs before JSON.parse runs.
export const MAX_DECOMPRESSED_BYTES = 32_768;

const VALID_LANGUAGES = new Set(['ru', 'kk', 'en']);
const VALID_SEVERITIES = new Set(['high', 'medium', 'low']);
const LIMITS = { findings: 12, missing: 8, type: 200, summary: 1_500, quote: 600, text: 1_500 };

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const isCleanText = (value, max) => typeof value === 'string' && value.trim() !== '' && value.length <= max;

async function compressDeflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

// Reads decompressed chunks incrementally and aborts immediately if output exceeds limit.
async function decompressDeflateRaw(bytes, maxBytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Decompressed share exceeds size limit');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

// Builds a compact, key-free share fragment for selected findings.
// `formatText(raw)` either keeps redaction bars or restores personal values.
export async function encodeShareFragment({
  review,
  selectedIndexes,
  formatText,
  language = 'ru',
  namesHidden = true,
  totalFindings = review.findings.length,
  compress = typeof CompressionStream === 'function',
}) {
  const chosen = [...new Set(selectedIndexes)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < review.findings.length)
    .sort((a, b) => a - b)
    .slice(0, LIMITS.findings)
    .map((i) => {
      const f = review.findings[i];
      return {
        s: f.severity,
        q: formatText(f.quote).slice(0, LIMITS.quote),
        p: formatText(f.problem).slice(0, LIMITS.text),
        a: formatText(f.suggestion).slice(0, LIMITS.text),
      };
    });

  // Compact single-letter keys keep Telegram links well within 4,096 chars.
  // Never includes order key, order id, erase password, memo or txids.
  const total = Number.isInteger(totalFindings)
    ? Math.max(chosen.length, Math.min(LIMITS.findings, totalFindings))
    : Math.max(chosen.length, Math.min(LIMITS.findings, review.findings.length));
  const payload = {
    v: 1,
    l: VALID_LANGUAGES.has(language) ? language : 'ru',
    t: formatText(review.documentType).slice(0, LIMITS.type),
    m: formatText(review.summary).slice(0, LIMITS.summary),
    f: chosen,
    ...(total > chosen.length ? { n: total } : {}),
    x: (review.missing ?? []).slice(0, LIMITS.missing).map((item) => formatText(item).slice(0, LIMITS.text)),
    r: Boolean(namesHidden),
  };

  const rawBytes = encoder.encode(JSON.stringify(payload));
  let encoded;
  if (compress) {
    const zipped = await compressDeflateRaw(rawBytes);
    encoded = `z.${toBase64Url(zipped)}`;
  } else {
    encoded = `u.${toBase64Url(rawBytes)}`;
  }
  return `${SHARE_PREFIX}${encoded}`;
}

export function buildShareUrl(baseUrl, fragment) {
  const cleanBase = String(baseUrl).split('#')[0].split('?')[0];
  return `${cleanBase}${fragment}`;
}

// Decodes and strictly validates an untrusted #share=... fragment.
// Returns { review, language, namesHidden } or null on any violation.
export async function decodeShareFragment(hash) {
  if (typeof hash !== 'string' || !hash.startsWith(SHARE_PREFIX)) return null;
  const body = hash.slice(SHARE_PREFIX.length).trim();
  if (!body || body.length > MAX_ENCODED_CHARS) return null;

  const mode = body.slice(0, 2);
  const data = body.slice(2);
  if ((mode !== 'z.' && mode !== 'u.') || !/^[A-Za-z0-9_-]+$/.test(data)) return null;

  let jsonText;
  try {
    const raw = fromBase64Url(data);
    if (mode === 'z.') {
      if (typeof DecompressionStream !== 'function') return null;
      const inflated = await decompressDeflateRaw(raw, MAX_DECOMPRESSED_BYTES);
      jsonText = decoder.decode(inflated);
    } else {
      if (raw.byteLength > MAX_DECOMPRESSED_BYTES) return null;
      jsonText = decoder.decode(raw);
    }
  } catch {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.v !== 1) return null;
  if (!isCleanText(parsed.t, LIMITS.type) || !isCleanText(parsed.m, LIMITS.summary)) return null;
  if (!Array.isArray(parsed.f) || parsed.f.length > LIMITS.findings) return null;
  if (
    parsed.n !== undefined &&
    (!Number.isInteger(parsed.n) || parsed.n < parsed.f.length || parsed.n > LIMITS.findings)
  ) {
    return null;
  }
  if (parsed.x !== undefined && (!Array.isArray(parsed.x) || parsed.x.length > LIMITS.missing)) return null;

  const findings = [];
  for (const item of parsed.f) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (
      !VALID_SEVERITIES.has(item.s) ||
      !isCleanText(item.q, LIMITS.quote) ||
      !isCleanText(item.p, LIMITS.text) ||
      !isCleanText(item.a, LIMITS.text)
    ) {
      return null;
    }
    findings.push({ severity: item.s, quote: item.q, problem: item.p, suggestion: item.a });
  }

  const missing = [];
  for (const item of parsed.x ?? []) {
    if (!isCleanText(item, LIMITS.text)) return null;
    missing.push(item);
  }

  return {
    language: VALID_LANGUAGES.has(parsed.l) ? parsed.l : null,
    namesHidden: parsed.r !== false,
    totalFindings: parsed.n ?? findings.length,
    review: {
      isContract: true,
      documentType: parsed.t.trim(),
      summary: parsed.m.trim(),
      findings,
      missing,
      droppedFindings: 0,
    },
  };
}

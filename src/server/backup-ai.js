// Backup AI client for any OpenAI-compatible chat/completions API.
//
// Disabled completely unless BACKUP_AI_KEY is set. Used only when every Overpay
// model has refused an outage without charging, so customers who already paid do
// not wait for an upstream outage while the page honestly names who read the text.

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_PER_DAY = 100;
// About a hundred ordinary contracts. Without it a few visitors with the longest texts, paid
// with free test coins, could use up the owner's tokens in days.
const CHARS_PER_DAY = 800_000;
const DEFAULT_TIMEOUT_MS = 120_000;

export class BackupAiError extends Error {
  constructor(message, { code = 'unknown', status = null } = {}) {
    super(message);
    this.name = 'BackupAiError';
    this.code = code;
    this.status = status;
    // Backup calls have no Overpay-style idempotent polling; retrying starts at Overpay again.
    this.unfinished = false;
  }
}

function normalizeEndpoint(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? '').trim());
  } catch {
    throw new Error('BACKUP_AI_URL must be a valid https URL');
  }
  if (parsed.protocol !== 'https:') throw new Error('BACKUP_AI_URL must use https');
  if (parsed.username || parsed.password) throw new Error('BACKUP_AI_URL must not contain credentials');
  parsed.hash = '';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = cleanPath.endsWith('/chat/completions') ? cleanPath : `${cleanPath}/chat/completions`;
  return { endpoint: parsed.href, hostname: parsed.hostname };
}

function parsePerDay(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_PER_DAY;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error('BACKUP_AI_PER_DAY must be a positive whole number');
  }
  return value;
}

function extractText(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => typeof part?.text === 'string')
      .map((part) => part.text)
      .join('');
  }
  return '';
}

function statusCode(status) {
  if (status === 401 || status === 403) return 'backup_auth_failed';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'upstream_unavailable';
  return 'backup_rejected';
}

export class BackupAiClient {
  #endpoint;
  #key;
  #model;
  #name;
  #perDay;
  #fetch;
  #now;
  #calls = []; // { time, chars } of the last 24 hours

  constructor({
    url,
    key,
    model,
    name,
    perDay = DEFAULT_PER_DAY,
    fetch = globalThis.fetch,
    now = Date.now,
  }) {
    const cleanKey = String(key ?? '').trim();
    if (!cleanKey) throw new Error('BACKUP_AI_KEY is not set');
    const { endpoint, hostname } = normalizeEndpoint(url);
    const cleanModel = String(model ?? '').trim();
    if (!cleanModel) throw new Error('BACKUP_AI_MODEL is not set');
    this.#endpoint = endpoint;
    this.#key = cleanKey;
    this.#model = cleanModel;
    this.#name = String(name ?? '').trim() || hostname;
    this.#perDay = parsePerDay(perDay);
    this.#fetch = fetch;
    this.#now = now;
  }

  get name() {
    return this.#name;
  }

  get model() {
    return this.#model;
  }

  // Safe public metadata for /api/info: never exposes key or URL.
  get info() {
    return { name: this.#name, model: this.#model };
  }

  toJSON() {
    return this.info;
  }

  #prune() {
    const current = this.#now();
    this.#calls = this.#calls.filter(({ time }) => current - time < DAY_MS);
  }

  get available() {
    this.#prune();
    const chars = this.#calls.reduce((sum, call) => sum + call.chars, 0);
    return this.#calls.length < this.#perDay && chars < CHARS_PER_DAY;
  }

  async complete({ messages, maxTokens, timeoutMs = DEFAULT_TIMEOUT_MS }) {
    if (!this.available) {
      throw new BackupAiError('Backup AI daily limit reached', { code: 'backup_limit_reached' });
    }
    // Count before sending so concurrent calls or a broken upstream cannot bypass the daily cap.
    this.#calls.push({ time: this.#now(), chars: messages.reduce((sum, { content }) => sum + content.length, 0) });

    const signal = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await this.#fetch(this.#endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.#key}`,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: this.#model, messages, max_tokens: maxTokens }),
        signal,
        // Our key must not follow a redirect to somebody else.
        redirect: 'error',
      });
    } catch (error) {
      // Never forward upstream transport error messages: they may include URLs or headers.
      const code = error?.name === 'TimeoutError' ? 'timeout' : 'no_connection';
      throw new BackupAiError('Backup AI did not answer', { code });
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch (error) {
      if (signal.aborted || error?.name === 'TimeoutError') {
        throw new BackupAiError('Backup AI did not answer', { code: 'timeout' });
      }
      payload = null;
    }
    if (!response.ok) {
      // Never include the response body in the error: some gateways echo invalid credentials.
      throw new BackupAiError(`Backup AI answered HTTP ${response.status}`, {
        code: statusCode(response.status),
        status: response.status,
      });
    }
    if (!payload || typeof payload !== 'object') {
      throw new BackupAiError('Backup AI gave an unreadable answer', { code: 'unreadable_answer' });
    }
    const text = extractText(payload);
    if (!text.trim()) {
      throw new BackupAiError('Backup AI returned no answer', { code: 'empty_answer' });
    }
    const model = typeof payload.model === 'string' && payload.model.trim() ? payload.model.trim() : this.#model;
    return { text, model, provider: this.#name, chargedCents: 0 };
  }
}

// Returns null when BACKUP_AI_KEY is absent so everything stays off by default.
export function createBackupAi(env, options = {}) {
  const key = env?.BACKUP_AI_KEY?.trim();
  if (!key) return null;
  return new BackupAiClient({
    url: env.BACKUP_AI_URL,
    key,
    model: env.BACKUP_AI_MODEL,
    name: env.BACKUP_AI_NAME,
    perDay: env.BACKUP_AI_PER_DAY,
    ...options,
  });
}

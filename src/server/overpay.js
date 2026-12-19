// Minimal client for Overpay's metered AI inference.
// Docs: https://overpay.com/docs/services/inference
// Every call is an order: an amount is held, the real cost is kept, and the
// rest of the hold returns to the balance.

const INFERENCE_LISTING_ID = '7d695e95-6c9c-5a26-a685-57fec7f8bfad';
const FAILED_STATUSES = new Set(['failed', 'cancelled', 'rejected']);

export class OverpayError extends Error {
  // `unfinished`: the call may still be running, or done and paid for. Asking
  // again with the same idempotency key returns it instead of buying another.
  constructor(message, { code = 'unknown', status = null, orderId = null, unfinished = false } = {}) {
    super(message);
    this.name = 'OverpayError';
    this.code = code;
    this.status = status;
    this.orderId = orderId;
    this.unfinished = unfinished;
  }
}

export class OverpayClient {
  #token;
  #baseUrl;
  #fetch;
  #sleep;

  constructor({
    token,
    baseUrl = 'https://overpay.com',
    fetch = globalThis.fetch,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }) {
    if (!token) throw new OverpayError('OVERPAY_TOKEN is not set', { code: 'token_missing' });
    this.#token = token;
    this.#baseUrl = baseUrl;
    this.#fetch = fetch;
    this.#sleep = sleep;
  }

  async #request(method, path, { body, headers } = {}) {
    const response = await this.#fetch(`${this.#baseUrl}/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.#token}`,
        Accept: 'application/json',
        ...(body && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    }).catch((error) => {
      const code = error.name === 'TimeoutError' ? 'timeout' : 'no_connection';
      throw new OverpayError('Overpay did not answer', { code, unfinished: true });
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new OverpayError(payload?.error ?? `Overpay answered HTTP ${response.status}`, {
        code: payload?.code,
        status: response.status,
        // A gateway error without a reason says nothing about the call itself.
        unfinished: response.status >= 500 && !payload?.code,
      });
    }
    return payload?.data;
  }

  // Long answers are offloaded to a download link. The link needs no sign-in,
  // so our key must not be sent to it.
  async #deliveredContent(order) {
    if (order.delivered_content) return order.delivered_content;
    // The answer is paid for already, so whatever goes wrong here is worth
    // another try with the same call.
    const failed = (status = null) =>
      new OverpayError('Could not download the answer', { code: 'download_failed', status, orderId: order.id, unfinished: true });
    const options = { signal: AbortSignal.timeout(30_000) };
    const response = await this.#fetch(order.delivered_content_url, options).catch(() => {
      throw failed();
    });
    if (!response.ok) throw failed(response.status);
    return response.text().catch(() => {
      throw failed();
    });
  }

  // Credits that can pay for inference, in US cents.
  async balanceCents() {
    const credits = await this.#request('GET', '/merchant_credits');
    if (!Array.isArray(credits)) throw new OverpayError('Overpay gave an unreadable answer', { code: 'unreadable_answer' });
    return Number(credits.find((credit) => credit.core)?.balance_cents ?? 0);
  }

  // The address that turns ZEC into credits, and the credits left.
  async allowance() {
    const data = await this.#request('GET', '/merchant_credits/allowance_address');
    if (!data?.address) throw new OverpayError('Overpay gave an unreadable answer', { code: 'unreadable_answer' });
    return { address: data.address, balanceCents: Number(data.balance_cents) };
  }

  // `idempotencyKey` must be stable for one customer order: a retry after a
  // crash or timeout then returns the same paid order instead of buying twice.
  async complete({
    model,
    messages,
    maxTokens,
    authorizationCents,
    idempotencyKey,
    timeoutMs = 180_000,
    pollMs = 1_500,
  }) {
    const placed = await this.#request('POST', '/orders', {
      headers: { 'Idempotency-Key': idempotencyKey },
      body: {
        listing_id: INFERENCE_LISTING_ID,
        buyer_note: JSON.stringify({ model, messages, max_tokens: maxTokens }),
        authorization_cents: authorizationCents,
        pay: 'merchant_credits',
      },
    });

    // An answer we cannot read says nothing about the call: ask for it again.
    if (!placed?.id) throw new OverpayError('Overpay gave an unreadable answer', { code: 'unreadable_answer', unfinished: true });
    const orderId = placed.id;
    if (placed.payment_status !== 'paid') {
      throw new OverpayError('Overpay did not accept the payment for this call', {
        code: placed.payment?.code ?? 'not_paid',
        orderId,
      });
    }

    const deadline = Date.now() + timeoutMs;
    let order = placed;
    while (order.fulfillment_status !== 'delivered') {
      if (FAILED_STATUSES.has(order.fulfillment_status)) {
        throw new OverpayError(order.fulfillment_error ?? 'Inference failed', {
          code: order.rejection?.reason_code ?? order.fulfillment_status,
          orderId,
        });
      }
      if (Date.now() >= deadline) {
        throw new OverpayError('Inference took too long', { code: 'timeout', orderId, unfinished: true });
      }
      await this.#sleep(pollMs);
      order = await this.#request('GET', `/orders/${encodeURIComponent(orderId)}`).catch((error) => {
        // The order is paid for already; trouble reading its state means ask again, not buy again.
        throw Object.assign(error, { orderId, unfinished: true });
      });
      if (!order?.id) {
        throw new OverpayError('Overpay gave an unreadable answer', { code: 'unreadable_answer', orderId, unfinished: true });
      }
    }

    const content = await this.#deliveredContent(order);
    let result;
    try {
      result = JSON.parse(content);
    } catch {
      throw new OverpayError('Could not read the answer', { code: 'download_failed', orderId, unfinished: true });
    }
    if (result.error || !result.description) {
      throw new OverpayError('Inference returned no answer', {
        code: result.reason_code ?? 'empty_answer',
        orderId,
      });
    }
    return {
      orderId,
      text: result.description,
      model: result.model,
      chargedCents: Number(order.captured_cents ?? result.charged_cents ?? 0),
    };
  }
}

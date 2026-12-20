// Formats a finished contract review as plain text for copying or saving,
// and builds a machine-readable JSON receipt without any key or personal data.
// Runs in the browser and in Node; never touches the network.

import { countKinds } from './evidence.js';
import { formatBlock, validTxids } from './journal.js';

export function buildReceiptJson({ order, review, info }) {
  const entries = Array.isArray(order?.entries) ? order.entries : [];
  const hiddenKinds = Object.fromEntries(countKinds(entries));
  const network = order?.network ?? info?.network ?? null;
  const txids = validTxids(order?.txids);
  const block = formatBlock(order?.block) ? Number(order.block) : null;
  const times = {};
  if (typeof order?.sealedAt === 'number' && Number.isFinite(order.sealedAt)) {
    times.sealedAt = new Date(order.sealedAt).toISOString();
  }
  for (const field of ['created', 'seen', 'paid', 'answered']) {
    const value = order?.times?.[field];
    if (typeof value === 'number' && Number.isFinite(value)) {
      times[field] = new Date(value).toISOString();
    }
  }
  return {
    schema: 'sybyr.receipt.v1',
    orderId: typeof order?.id === 'string' ? order.id : null,
    network,
    block,
    txids,
    times,
    demoPaid: Boolean(order?.demoPaid),
    recoveredByMemo: Boolean(!order?.address),
    recordedReviewDate: /^\d{4}-\d\d-\d\d$/.test(review?.recorded ?? '') ? review.recorded : null,
    redaction: {
      hiddenCount: entries.length,
      hiddenKinds,
    },
    ai: {
      model: typeof review?.model === 'string' ? review.model : null,
      costCents: typeof review?.costCents === 'number' && Number.isFinite(review.costCents) ? review.costCents : null,
      priceTenge: typeof info?.tenge === 'number' && Number.isFinite(info.tenge) ? info.tenge : null,
      priceCents: typeof info?.priceCents === 'number' && Number.isFinite(info.priceCents) ? info.priceCents : null,
    },
    guarantees: [
      { check: 'local_redaction', verifiedBy: order?.address ? 'browser' : 'redacted_in_answer' },
      { check: 'key_delivery', verifiedBy: order?.demoPaid ? 'demo_server' : 'zcash_shielded_memo' },
      { check: 'server_erasure', verifiedBy: 'server_claim' },
    ],
    limits: [
      'Server erasure after the review cannot be verified from outside.',
      'Overpay and the AI model receive the redacted contract text.',
      'The memo key stays in the receiving view-only wallet database (UFVK), and the server sees the client IP unless VPN or Tor is used.',
    ],
  };
}

export function formatReport({ review, show, t }) {
  const lines = [show(review.documentType), '', show(review.summary)];
  if (!review.isContract) lines.push('', t('notContract'));
  if (review.recorded) lines.push('', t('recordedNote', { date: review.recorded.split('-').reverse().join('.') }));

  if (review.findings.length > 0) {
    const counts = ['high', 'medium', 'low']
      .map((level) => [level, review.findings.filter((finding) => finding.severity === level).length])
      .filter(([, count]) => count > 0)
      .map(([level, count]) => `${t(level)}: ${count}`);
    lines.push('', counts.join(' · '));
    review.findings.forEach(({ severity, quote, problem, suggestion }, index) => {
      lines.push(
        '',
        `${index + 1}. [${t(severity)}] ${show(quote)}`,
        show(problem),
        `${t('suggestion')}: ${show(suggestion)}`,
      );
    });
  } else if (review.isContract) {
    lines.push('', t('noFindings'));
  }

  if (review.missing.length > 0) {
    lines.push('', t('missing'));
    for (const item of review.missing) lines.push(`- ${show(item)}`);
  }

  lines.push('', t('disclaimer'));
  return lines.join('\n');
}

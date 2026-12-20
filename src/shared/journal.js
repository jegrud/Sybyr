// Builds the customer's real-time order event journal and formats Zcash block
// heights. Never invents events or block numbers that were not reported.

const TXID_HEX = /^[0-9a-f]{64}$/i;
// JavaScript Date accepts epoch timestamps up to ±8.64e15 ms; larger finite values become Invalid Date.
const MAX_DATE_MS = 8.64e15;

const isTimestamp = (value) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_DATE_MS;

// Formats a positive integer block height with non-breaking spaces: 4 764 268.
export function formatBlock(height) {
  if (typeof height !== 'number' || !Number.isSafeInteger(height) || height <= 0) return null;
  return String(height).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
}

// Formats an epoch millisecond timestamp as local 24-hour HH:MM:SS.
export function formatClock(ms) {
  if (!isTimestamp(ms)) return null;
  const date = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function validTxids(txids) {
  if (!Array.isArray(txids)) return [];
  return txids.filter((id) => typeof id === 'string' && TXID_HEX.test(id));
}

// Produces an ordered list of strictly observed milestones for an order.
export function buildJournalEvents({ times = null, block = null, txids = [], network = null, sealedAt = null } = {}) {
  const events = [];
  const created = isTimestamp(times?.created) ? times.created : isTimestamp(sealedAt) ? sealedAt : null;
  if (created !== null) {
    events.push({ kind: 'created', time: created, block: null, txids: [] });
  }
  if (isTimestamp(times?.seen)) {
    events.push({ kind: 'seen', time: times.seen, block: null, txids: [] });
  }
  if (isTimestamp(times?.paid)) {
    events.push({
      kind: 'paid',
      time: times.paid,
      block: formatBlock(block) ? block : null,
      txids: network === 'test' ? validTxids(txids) : [],
    });
  }
  if (isTimestamp(times?.answered)) {
    events.push({ kind: 'answered', time: times.answered, block: null, txids: [] });
  }
  return events;
}

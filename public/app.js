// The customer's side. Everything private happens here: hiding personal data,
// making the key, encrypting the contract and decrypting the answer.

import qrcode from './vendor/qrcode.mjs';
import { mountCheat } from './cheat.js';
import { mountVersionDiff } from './diff.js';
import { readDocx } from './docx.js';
import { renderEvidence } from './evidence.js';
import { createFourViews } from './four-views.js';
import { renderLetter } from './letter.js';
import { readPdf } from './pdf.js';
import { renderShare } from './share.js';
import { TEXTS } from './i18n.js';
import {
  buildMemo,
  createOrderKey,
  deriveErasePassword,
  deriveOrderId,
  fingerprint,
  fromBase64Url,
  seal,
  toBase64Url,
  unseal,
} from './shared/envelope.js';
import { countKinds, extractAccessKey, inspectAccessKey } from './shared/evidence.js';
import { wrapDocument } from './shared/transit.js';
import { buildJournalEvents, formatBlock, formatClock, validTxids } from './shared/journal.js';
import { quickCheck } from './shared/quick-check.js';
import { redact, restore } from './shared/redact.js';
import { buildReceiptJson, formatReport } from './shared/report.js';
import { decodeShareFragment } from './shared/share.js';
import { buildPaymentUri, classifyAddress, formatZec, inspectAddress } from './shared/zip321.js';

const POLL_MS = 2_000;
// The block in the header grows about once in 25 seconds on testnet.
const INFO_MS = 30_000;
const LIVE_REDACT_MS = 200;
// Blocks come every 25 seconds on average, but now and then not for minutes.
const SLOW_MS = 90_000;
// A server that was asleep reads the chain first and cannot take an order yet.
const SILENT_MS = 4_000;
const WAKING_MS = 3 * 60_000;
// Not ours: anybody can look up there how little of a payment is public.
const EXPLORER = 'https://testnet.zcashexplorer.app/transactions/';
const MIN_CHARS = 80;
const MAX_TEXT_BYTES = 2_000_000;
// Measured real Overpay costs from samples/review-{en,ru,kk}.json (2.22, 2.25, 3.31 cents).
const SAMPLE_COST_MIN_CENTS = 2.22;
const SAMPLE_COST_MAX_CENTS = 3.31;
const SAVED_ORDER = 'sybyr-order';
const STEPS = ['write', 'review', 'pay', 'result'];
const EXAMPLES = { ru: 'rental-ru', kk: 'rental-kk', en: 'rental-en' };
const PROBLEMS = new Set(['no_memo', 'wrong_memo', 'underpaid', 'failed', 'lost', 'offline']);
// While one of these is shown, a (new) payment is still expected.
const PAYABLE = new Set(['waiting', 'no_memo', 'wrong_memo', 'underpaid', 'offline']);

const $ = (id) => document.getElementById(id);

let language = 'ru';
let info = null;
let extraTerms = [];
let keep = [];
let redacted = null;
let quickFindings = [];
// { id, key, entries, sent, wire, address, zatoshis, network }, and a ticket where the
// server may lose its disk. `sent` is the request with the document sealed by the order
// key; `wire` is what really left the browser: the same, with the document wrapped once
// more for the server's hourly key (see shared/transit.js). An order opened with a memo
// has no address and no entries: they existed only in the tab that was closed.
let order = null;
let exampleText = null; // Set while the field holds our example, unchanged.
let review = null;
let activeSeverity = null; // Optional filter on step 4 when findings span multiple levels.
let status = null; // { state, reason, demo, zatoshis, receivedZatoshis }
let pollTimer = null;
let liveTimer = null;
let reportCopyTimer = null;
let inspectSeq = 0;
let sourceSeq = 0;
let exampleSeq = 0;
let shareSeq = 0;
let seenSince = null; // When this page first saw the payment wait for a block.
let shownAlert = null;
let placing = null; // AbortController for an order waiting for the server to wake up.
let fourViews = null;
let storageBlocked = false;
let orderSourceText = ''; // Kept only in this tab's memory for offline version diff; never stored or sent.
let writeDiff = null;
let cheat = null;
let resultDiff = null;
let currentStep = 'write';

const t = (key, values = {}) =>
  TEXTS[language][key].replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');

// Placeholders are always written in Russian inside the text. People see them in
// the language of the page.
const kindLabel = (kind) => (Object.hasOwn(TEXTS[language].kinds, kind) ? TEXTS[language].kinds[kind] : kind);

// Immune to wall-clock adjustments (NTP or manual clock rewind).
const monotonicNow = () => globalThis.performance?.now?.() ?? Date.now();

function safeBigInt(value, fallback = 0n) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  return fallback;
}

// Restores orders saved by older versions of the page without crashing on
// missing or malformed fields. Returns null only when id/key itself is unusable.
function normalizeSavedOrder(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id || typeof raw.key !== 'string') return null;
  try {
    buildMemo(fromBase64Url(raw.key));
  } catch {
    return null;
  }
  const entries = Array.isArray(raw.entries)
    ? raw.entries.filter(
        (entry) =>
          entry && typeof entry === 'object'
          && typeof entry.token === 'string' && typeof entry.value === 'string' && typeof entry.kind === 'string',
      )
    : [];
  const rawSent = raw.sent;
  const sent =
    rawSent && typeof rawSent === 'object'
    && typeof rawSent.id === 'string' && typeof rawSent.document === 'string'
    && typeof rawSent.eraseHash === 'string' && typeof rawSent.language === 'string'
      ? rawSent
      : null;
  const network = raw.network === 'main' || raw.network === 'test' ? raw.network : null;
  const zatoshis = safeBigInt(raw.zatoshis, 0n);
  const validPayment = Boolean(
    typeof raw.address === 'string' && network && zatoshis > 0n && classifyAddress(raw.address, network) === 'ok',
  );
  const normalized = {
    id: raw.id,
    key: raw.key,
    entries,
    isExample: Boolean(raw.isExample),
    demoPaid: Boolean(raw.demoPaid),
    done: Boolean(raw.done),
    sealedAt: typeof raw.sealedAt === 'number' && Number.isFinite(raw.sealedAt) && raw.sealedAt > 0 ? raw.sealedAt : null,
    times: raw.times && typeof raw.times === 'object' && !Array.isArray(raw.times) ? raw.times : null,
    block: formatBlock(raw.block) ? raw.block : null,
    txids: validTxids(raw.txids),
  };
  if (sent) normalized.sent = sent;
  const wire = raw.wire;
  if (
    sent && wire && typeof wire === 'object' && wire.id === sent.id && wire.wrapped && typeof wire.wrapped === 'object'
    && typeof wire.wrapped.keyId === 'string' && typeof wire.wrapped.clientKey === 'string' && typeof wire.wrapped.sealed === 'string'
  ) {
    normalized.wire = wire;
  }
  if (validPayment) {
    normalized.address = raw.address;
    normalized.zatoshis = zatoshis.toString();
    normalized.network = network;
    if (sent && typeof raw.ticket === 'string' && raw.ticket) {
      normalized.ticket = raw.ticket;
      if (typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)) normalized.createdAt = raw.createdAt;
    }
  }
  return normalized;
}

function readSavedOrder() {
  try {
    return sessionStorage.getItem(SAVED_ORDER);
  } catch {
    storageBlocked = true;
    return null;
  }
}

function removeSavedOrder() {
  try {
    sessionStorage.removeItem(SAVED_ORDER);
  } catch {
    storageBlocked = true;
  }
}

function updateStorageWarning() {
  $('storage-warning').hidden = !(storageBlocked && order?.address && !review);
}

function saveOrder() {
  if (!order?.address || order.erased) return;
  try {
    sessionStorage.setItem(SAVED_ORDER, JSON.stringify(order));
    storageBlocked = false;
  } catch {
    storageBlocked = true;
  }
  updateStorageWarning();
}

function selectNodeText(node) {
  if (!node) return;
  if (typeof node.select === 'function') {
    node.focus?.();
    node.select();
    return;
  }
  const range = document.createRange?.();
  if (!range) return;
  range.selectNodeContents(node);
  const selection = getSelection();
  selection?.removeAllRanges?.();
  selection?.addRange?.(range);
}

async function copyText(text, fallbackNode = null) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (fallbackNode) selectNodeText(fallbackNode);
    return false;
  }
}
// Text always goes in as text, never as HTML: it comes from documents and AI.
function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function showAlert(key, values) {
  shownAlert = key ? { key, values } : null;
  $('alert').hidden = !key;
  $('alert').classList.toggle('calm', key === 'waking');
  $('alert').textContent = key ? t(key, values) : '';
  if (key) $('alert').scrollIntoView({ block: 'center' });
}

// A file or example that is still loading must not arrive in a later step, and
// its button must work again, because nobody waits for it any more.
function abandonLoads() {
  sourceSeq += 1;
  exampleSeq += 1;
  for (const id of ['open-file', 'use-example', 'see-example', 'hero-example', 'ai-down-example']) $(id).disabled = false;
}

function updateAiDown() {
  const backup = info?.backupAi ?? null;
  // When Overpay is down and a backup company will read the contract, disclose it before payment too.
  const beforePayment =
    currentStep === 'write' ||
    currentStep === 'review' ||
    (currentStep === 'pay' && !order?.done && (!status || PAYABLE.has(status.state)));
  const show = Boolean(info?.aiDown && (backup ? beforePayment : currentStep === 'write' || currentStep === 'review'));
  $('ai-down').hidden = !show;
  // Before the order the offer, after it what the customer decided. An order opened by its
  // memo in another browser does not say what that was.
  const decided = currentStep === 'pay' && order?.sent;
  const allowed = Boolean(order?.sent?.backup || order?.isExample);
  const key = decided ? (allowed ? 'aiBackupActive' : 'aiBackupWaits') : 'aiBackupOffer';
  $('ai-down-text').textContent = backup ? t(key, backup) : t('aiDown');
  $('ai-down-example').hidden = Boolean(backup);
  // The warning brings the same button when no backup is configured.
  $('see-example').hidden = show && !backup;
}

function showStep(step, { focus = true } = {}) {
  currentStep = step;
  if (step !== 'review') placing?.abort();
  if (step !== 'write') abandonLoads();
  showAlert(null);
  const active = STEPS.indexOf(step);
  STEPS.forEach((name, index) => {
    $(`step-${name}`).hidden = name !== step;
    const pill = $(`step-pill-${name}`);
    pill.dataset.state = index < active ? 'done' : index === active ? 'active' : 'todo';
    if (index === active) pill.setAttribute('aria-current', 'step');
    else pill.removeAttribute('aria-current');
  });
  $('intro').hidden = step !== 'write';
  $('compare').hidden = step !== 'write';
  $('cheat').hidden = step !== 'write';
  $('economics').hidden = !info || step !== 'write';
  updateAiDown();
  fourViews?.setVisible(step === 'write');
  if (focus) {
    const heading = $(`step-${step}`).querySelector('h2');
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: 'start' });
  }
}

// ---- language ----

function setLanguage(next) {
  language = next;
  clearTimeout(reportCopyTimer);
  document.documentElement.lang = next;
  document.title = t('pageTitle');
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  $('source').placeholder = t('placeholder');
  $('hide-word').placeholder = t('hideWordPlaceholder');
  for (const node of document.querySelectorAll('[data-i18n-label]')) {
    node.setAttribute('aria-label', t(node.dataset.i18nLabel));
  }
  for (const button of document.querySelectorAll('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === next));
  }
  renderInfo();
  fourViews?.refreshLanguage();
  writeDiff?.refresh();
  resultDiff?.refresh();
  cheat?.refresh();
  updateLiveRedact();
  updateRecoverPreview();
  updateRefundHint();
  if (shownAlert) $('alert').textContent = t(shownAlert.key, shownAlert.values);
  if (redacted) {
    renderPreview();
    renderQuickCheck();
  }
  if (order && !review) renderPayment();
  if (status) renderStatus();
  if (review) renderReview();
}

// ---- server ----

async function api(method, path, body, signal, password) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(password && { Authorization: `Sybyr ${password}` }),
    },
    body: body && JSON.stringify(body),
    signal,
  });
  const payload = await response.json();
  if (!response.ok) throw Object.assign(new Error(payload.error), { status: response.status });
  return payload;
}

async function loadInfo() {
  const fresh = await api('GET', '/info').catch(() => null);
  // Keep what we already learned if a refresh fails transiently.
  if (fresh) info = fresh;
  renderInfo();
  // Some parts of an open order depend on what the server offers.
  if (order && status) renderStatus();
  if (order && review) renderReviewInfo();
  return Boolean(fresh);
}

// The coins are left out on buttons: there the payment step names the exact amount.
function formatPrice(source = info, { coins = true } = {}) {
  if (!source?.tenge) return '';
  const parts = [`${source.tenge}\u00a0₸`];
  if (typeof source.priceCents === 'number' && Number.isFinite(source.priceCents) && source.priceCents > 0) {
    parts.push(`~$${(source.priceCents / 100).toFixed(2)}`);
  }
  const zats = safeBigInt(source.zatoshis, 0n);
  if (coins && zats > 0n) {
    parts.push(`${formatZec(zats)}\u00a0${source.network === 'main' ? 'ZEC' : 'TAZ'}`);
  }
  return parts.join(' · ');
}

function updatePaymentButton() {
  const isExample = Boolean(redacted && redacted.text === exampleText && info?.demoPayment);
  const price = formatPrice(info, { coins: false });
  // Until the server has named the price there is nothing to put in brackets.
  $('to-payment').textContent = t(isExample ? 'toPaymentDemo' : 'toPayment', { price }).replace(/\s*\(\)$/, '');
  const note = $('payment-next-note');
  note.textContent = t(isExample ? 'paymentNextDemo' : 'paymentNextOwn');
  note.dataset.tone = isExample ? 'demo' : 'own';
  // Asked only when it matters, and never ticked beforehand.
  const ask = Boolean(info?.aiDown && info.backupAi && redacted && redacted.text !== exampleText);
  $('backup-consent').hidden = !ask;
  $('backup-consent-text').textContent = ask ? t('backupConsent', info.backupAi) : '';
  if (!ask) $('backup-allowed').checked = false;
}

function renderInfo() {
  const tipBlock = formatBlock(info?.block);
  $('chain-tip').hidden = !tipBlock;
  if (tipBlock) {
    const netLabel = info.network === 'main' ? 'mainnet' : 'testnet';
    const full = t('chainTip', { network: netLabel, block: tipBlock });
    const splitAt = full.indexOf(' · ');
    if (splitAt > 0) {
      $('chain-tip-text').replaceChildren(
        element('span', { className: 'chain-net', textContent: full.slice(0, splitAt + 3) }),
        element('span', { textContent: full.slice(splitAt + 3) }),
      );
    } else {
      $('chain-tip-text').textContent = full;
    }
  }
  updateAiDown();
  updatePaymentButton();
  $('sees-model-text').textContent =
    info?.backupAi && info.aiDown ? t('seesModelTextBackup', info.backupAi) : t('seesModelText');
  const price = formatPrice(info);
  $('price-pitch').hidden = !price;
  $('price-pitch').textContent = price ? t('pricePitch', { price }) : '';
  $('testnet').hidden = info?.network !== 'test';
  $('testnet').textContent = t(info?.simulated ? 'simulated' : 'testnet');
  $('temporary').hidden = !info?.temporary;
  $('wallet-help').hidden = info?.network !== 'test';
  const { completed = 0, earnedCents = 0, spentCents = 0, onChain = 0 } = info?.stats ?? {};
  $('on-chain').hidden = onChain === 0;
  $('on-chain').textContent = t('onChain', { n: onChain });
  // A judge sees at once that payments really happened, and where to try to break one.
  $('hero-proof').hidden = onChain === 0;
  $('hero-proof-text').textContent = t(info?.network === 'test' ? 'heroProofTest' : 'heroProof', { n: onChain });
  // Without a real exchange rate there is no honest number of dollars.
  $('totals').hidden = completed === 0 || info?.stats?.earnedCents == null;
  $('totals').textContent = t(info?.network === 'test' ? 'totalsTest' : 'totals', {
    n: completed,
    earned: (earnedCents / 100).toFixed(2),
    spent: (spentCents / 100).toFixed(2),
  });
  const funding = info?.funding;
  // Before the first check of the balance there is nothing to show.
  $('funding').hidden = !funding?.enabled || funding.creditCents === null;
  $('funding').textContent = t(funding?.simulated ? 'fundingTest' : 'funding', {
    credit: ((funding?.creditCents ?? 0) / 100).toFixed(2),
    n: funding?.topUps,
    sum: ((funding?.toppedUpCents ?? 0) / 100).toFixed(2),
  });
  renderEconomics();
  if (!$('quick-check').hidden) renderQuickCheck();
}

function renderEconomics() {
  $('economics').hidden = !info || currentStep !== 'write';
  if (!info) return;
  const unit = info.network === 'main' ? 'ZEC' : 'TAZ';
  const zats = safeBigInt(info.zatoshis, 0n);
  const hasUsd = typeof info.priceCents === 'number' && Number.isFinite(info.priceCents) && info.priceCents > 0;
  const priceParts = [];
  if (zats > 0n) priceParts.push(`${formatZec(zats)} ${unit}`);
  if (hasUsd) priceParts.push(`~$${(info.priceCents / 100).toFixed(2)}`);
  $('econ-price').textContent = `${info.tenge} ₸`;
  $('econ-price-sub').textContent = priceParts.join(' · ');

  const { completed = 0, spentCents = 0, onChain = 0 } = info.stats ?? {};
  const hasLiveCost = completed > 0 && spentCents > 0;
  const avgCents = hasLiveCost ? spentCents / completed : SAMPLE_COST_MAX_CENTS;
  if (hasLiveCost) {
    $('econ-cost').textContent = `$${(avgCents / 100).toFixed(2)}`;
    $('econ-cost-sub').textContent = t('econCostLiveSub', { n: completed });
  } else {
    $('econ-cost').textContent = `$${(SAMPLE_COST_MIN_CENTS / 100).toFixed(2)}–$${(SAMPLE_COST_MAX_CENTS / 100).toFixed(2)}`;
    $('econ-cost-sub').textContent = t('econCostSampleSub');
  }

  if (hasUsd) {
    const netCents = Math.max(0, info.priceCents - avgCents);
    // Ratio of net remainder to AI cost so the multiple matches the displayed figure.
    const ratio = Math.max(1, Math.floor(netCents / avgCents));
    $('econ-margin').textContent = `~$${(netCents / 100).toFixed(2)}`;
    const marginKey = hasLiveCost
      ? info.network === 'test'
        ? 'econMarginLiveTest'
        : 'econMarginLive'
      : info.network === 'test'
        ? 'econMarginSampleTest'
        : 'econMarginSample';
    $('econ-margin-sub').textContent = t(marginKey, { ratio });
  } else {
    $('econ-margin').textContent = '—';
    $('econ-margin-sub').textContent = '';
  }

  $('econ-chain').textContent = String(onChain);
  $('econ-chain-sub').textContent = t(info.network === 'test' ? 'econChainTest' : 'econChainMain');

  const funding = info.funding;
  if (funding?.enabled && funding.creditCents !== null) {
    $('econ-funding-note').textContent = t(funding.simulated ? 'econFundingSim' : 'econFundingOn', {
      credit: (funding.creditCents / 100).toFixed(2),
      n: funding.topUps,
      sum: (funding.toppedUpCents / 100).toFixed(2),
    });
  } else if (funding?.enabled) {
    $('econ-funding-note').textContent = t(funding.simulated ? 'econFundingSimWait' : 'econFundingGuard');
  } else {
    const left = funding?.creditCents ?? null;
    const credit = left === null ? '' : `${t('econCredit', { credit: (left / 100).toFixed(2) })} `;
    $('econ-funding-note').textContent = credit + t('econFundingOff');
  }
}

// ---- step 1 and 2: the contract ----

function updateLiveRedact() {
  clearTimeout(liveTimer);
  writeDiff?.refresh();
  const node = $('live-redact');
  const guide = $('step1-guide');
  const text = $('source').value.trim();
  if (text.length < MIN_CHARS) {
    node.hidden = true;
    node.textContent = '';
    guide.dataset.tone = 'empty';
    guide.textContent = t('step1GuideEmpty');
    quickFindings = [];
    $('quick-check').hidden = true;
    $('quick-check').open = false;
    $('quick-list').replaceChildren();
    $('review-quick-note').hidden = true;
    return;
  }
  const max = info?.maxDocumentChars ?? 60_000;
  if (text.length > max) {
    node.dataset.tone = 'warn';
    node.textContent = t('errorLong', { max });
    node.hidden = false;
    guide.dataset.tone = 'empty';
    guide.textContent = t('step1GuideEmpty');
    quickFindings = [];
    $('quick-check').hidden = true;
    $('quick-check').open = false;
    $('quick-list').replaceChildren();
    $('review-quick-note').hidden = true;
    return;
  }
  const { entries } = redact(text);
  if (entries.length > 0) {
    const kinds = countKinds(entries).map(([kind, n]) => `${kindLabel(kind)}: ${n}`).join(', ');
    node.dataset.tone = 'good';
    node.textContent = t('liveRedactFound', { n: entries.length, kinds });
  } else {
    node.dataset.tone = 'neutral';
    node.textContent = t('liveRedactNone');
  }
  node.hidden = false;
  guide.dataset.tone = 'ready';
  guide.textContent = t('step1GuideReady');
  quickFindings = quickCheck(text);
  renderQuickCheck();
}

function openReview() {
  const text = $('source').value.trim();
  if (text.length < MIN_CHARS) return showAlert('errorEmpty');
  const max = info?.maxDocumentChars ?? 60_000;
  if (text.length > max) return showAlert('errorLong', { max });
  extraTerms = [];
  keep = [];
  $('hide-word').value = '';
  $('backup-allowed').checked = false; // Permission is for one contract.
  // Asked anew each time: the AI may have gone down or come back since.
  loadInfo();
  quickFindings = quickCheck(text);
  renderPreview();
  renderQuickCheck();
  return showStep('review');
}

function renderQuickCheck() {
  const box = $('quick-check');
  box.hidden = false;
  box.dataset.highlight = info?.aiDown && !info?.backupAi && quickFindings.length > 0 ? 'true' : 'false';
  $('quick-summary').textContent =
    quickFindings.length > 0 ? t('quickFound', { n: quickFindings.length }) : t('quickNone');
  const reasons = TEXTS[language].quickReasons;
  $('quick-list').replaceChildren(
    ...quickFindings.map(({ id, quote }) =>
      element(
        'li',
        {},
        element('strong', { className: 'quick-reason', textContent: Object.hasOwn(reasons, id) ? reasons[id] : id }),
        element('blockquote', { className: 'quick-quote', textContent: quote }),
      ),
    ),
  );
  const note = $('review-quick-note');
  note.hidden = quickFindings.length === 0;
  note.textContent = quickFindings.length > 0 ? t('reviewQuickNote', { n: quickFindings.length }) : '';
}

function renderPreview() {
  redacted = redact($('source').value.trim(), { extraTerms, keep });
  const entries = new Map(redacted.entries.map((entry) => [entry.token, entry]));
  const parts = redacted.text.split(/(\[[\p{L}]+_\d+\])/u).map((part) => {
    const entry = entries.get(part);
    if (!entry) return part;
    const bar = element('button', { type: 'button', className: 'bar', title: entry.value });
    bar.textContent = kindLabel(entry.kind);
    bar.setAttribute('aria-label', t('barRevealLabel', { kind: kindLabel(entry.kind), value: entry.value }));
    bar.addEventListener('click', () => {
      if (placing) {
        placing.abort();
        showAlert(null);
      }
      keep.push(entry.value);
      extraTerms = extraTerms.filter((term) => term.toLowerCase() !== entry.value.toLowerCase());
      renderPreview();
    });
    return bar;
  });
  $('preview').replaceChildren(...parts);
  $('hidden-count').textContent = t('hiddenCount', { n: redacted.entries.length });
  $('reset-redaction').hidden = extraTerms.length === 0 && keep.length === 0;
  updatePaymentButton();
}

function hideTerm(raw, emptyAlert) {
  const term = raw.trim();
  const before = redacted.text;
  if (term.length > 1) {
    extraTerms.push(term);
    // Also what was shown as part of a longer value, or the word would stay visible.
    keep = keep.filter((value) => !value.toLowerCase().includes(term.toLowerCase()));
    renderPreview();
  }
  // Part of a word or an absent term is not matched, so nothing would have been hidden.
  if (term.length <= 1 || redacted.text === before) {
    extraTerms = extraTerms.filter((value) => value !== term);
    showAlert(emptyAlert);
    return false;
  }
  placing?.abort();
  showAlert(null);
  return true;
}

function hideSelection() {
  const selection = getSelection();
  const inside = selection.rangeCount > 0 && $('preview').contains(selection.getRangeAt(0).commonAncestorContainer);
  hideTerm(inside ? selection.toString() : '', 'selectFirst');
}

function hideTypedWord() {
  if (hideTerm($('hide-word').value, 'wordNotFound')) $('hide-word').value = '';
}

function resetRedaction() {
  placing?.abort();
  extraTerms = [];
  keep = [];
  $('hide-word').value = '';
  showAlert(null);
  renderPreview();
}

async function extractContractText(file) {
  const name = file.name.toLowerCase();
  // A photo of a paper contract gets an answer of its own: how to take the text out of it.
  if (file.type?.startsWith('image/')) throw Object.assign(new Error('A picture'), { code: 'scan' });
  if (name.endsWith('.pdf')) return readPdf(file);
  if (name.endsWith('.docx')) return readDocx(file);
  if (file.size > MAX_TEXT_BYTES) throw new Error('The file is too large');
  const text = await file.text();
  // Reject binary files (such as legacy .doc or photos) instead of pasting garbage.
  if (text.includes('\0')) throw new Error('Binary file');
  return text;
}

async function readFile(file) {
  const seq = ++sourceSeq;
  $('open-file').disabled = true;
  $('use-example').disabled = true;
  try {
    const text = await extractContractText(file);
    if (seq !== sourceSeq) return;
    $('source').value = text;
    exampleText = null;
    showAlert(null);
    updateLiveRedact();
  } catch (error) {
    if (seq === sourceSeq) showAlert(error.code === 'scan' ? 'errorScan' : 'errorFile');
  } finally {
    if (seq === sourceSeq) {
      $('open-file').disabled = false;
      $('use-example').disabled = false;
    }
  }
}

// ---- step 3: the payment ----

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

// The request as it leaves the browser: the sealed document wrapped for the server's
// current key, made right now with a one-time key of ours that is never stored.
async function wireOf(sent, extra = {}, fresh = false) {
  const previous = info?.transitKey?.id ?? null;
  let loaded = true;
  if (fresh || !info?.transitKey) loaded = await loadInfo();
  const transitKey = info?.transitKey;
  // Never without the outer layer: a server that is still waking up, or somebody on the way
  // who cut the key out, must not get the contract under one layer only. We wait and ask again.
  if (!transitKey || (fresh && (!loaded || transitKey.id === previous))) throw new Error('unavailable');
  const { document, ...rest } = sent;
  return { ...rest, ...extra, wrapped: await wrapDocument({ orderId: sent.id, transitKey, document }) };
}

// The server replaces its key every hour. If it did so between our last look and this
// request, it says so, and we ask for the new key and send again: the customer sees nothing.
async function sendWrapped(method, path, sent, extra, signal) {
  for (let attempt = 1; ; attempt += 1) {
    const wire = await wireOf(sent, extra, attempt > 1);
    try {
      return { wire, answer: await api(method, path, wire, signal) };
    } catch (error) {
      if (error.message !== 'transit_key_expired' || attempt >= 3) throw error;
    }
  }
}

// Places the order, however long the server needs to wake up, and says so.
async function placeOrder(sent, signal) {
  const explain = setTimeout(() => showAlert('waking'), SILENT_MS);
  try {
    for (const end = monotonicNow() + WAKING_MS; ; await wait(3_000, signal)) {
      try {
        return await sendWrapped('POST', '/orders', sent, {}, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        // No status: no connection, or the host's own page instead of our answer.
        const waking = error.status === undefined || error.message === 'unavailable';
        if (!waking || monotonicNow() > end) throw error;
        showAlert('waking');
      }
    }
  } finally {
    clearTimeout(explain);
  }
}

async function createOrder() {
  placing?.abort();
  const attempt = new AbortController();
  placing = attempt;
  const { signal } = attempt;
  // Frozen before any await, so later edits cannot drift from what was sealed.
  const { text, entries } = redacted;
  const rawSource = $('source').value.trim();
  const isExample = text === exampleText;
  const backup = !$('backup-consent').hidden && $('backup-allowed').checked;
  $('to-payment').disabled = true;
  try {
    const key = createOrderKey();
    const id = await deriveOrderId(key);
    const sent = {
      id,
      document: toBase64Url(await seal(key, 'document', text)),
      language,
      eraseHash: await fingerprint(await deriveErasePassword(key)),
      ...(backup && { backup }),
    };
    if (signal.aborted) return;
    const { wire, answer: created } = await placeOrder(sent, signal);
    if (signal.aborted) return;
    placing = null;
    $('to-payment').disabled = false;
    // Our own example with the automatic hiding, so nothing in it is the visitor's.
    order = { id, key: toBase64Url(key), entries, sent, wire, isExample, demoPaid: false, sealedAt: Date.now(), ...created };
    orderSourceText = rawSource;
    // This tab only: closing it erases the key.
    saveOrder();
    status = { state: 'waiting' };
    openPayment();
  } catch (error) {
    if (signal.aborted) return;
    showAlert(error.status === 429 ? 'errorTooMany' : 'errorServer');
  } finally {
    if (placing === attempt) {
      placing = null;
      $('to-payment').disabled = false;
    }
  }
}

function openPayment() {
  shareSeq += 1;
  renderPayment();
  renderStatus();
  showStep('pay');
  if (!info) loadInfo();
  poll();
}

function drawQr(text) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  let path = '';
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      if (code.isDark(row, column)) path += `M${column} ${row}h1v1h-1z`;
    }
  }
  const make = (tag, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };
  const svg = make('svg', { viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': t('qrLabel'), 'shape-rendering': 'crispEdges' });
  svg.append(make('path', { d: path, fill: '#000' }));
  return svg;
}

function copyField(label, value, shown = value, className = '') {
  const code = element('code', { textContent: shown, title: value });
  const button = element('button', { type: 'button', textContent: t('copy') });
  let resetTimer = null;
  button.addEventListener('click', async () => {
    const ok = await copyText(value, code);
    clearTimeout(resetTimer);
    button.textContent = t(ok ? 'copied' : 'copyManual');
    resetTimer = setTimeout(() => (button.textContent = t('copy')), ok ? 1_500 : 3_000);
  });
  return [element('dt', { textContent: t(label) }), element('dd', { className }, code, button)];
}

// Everything on the page that holds the key or text of an order.
const ORDER_PARTS = [
  'qr', 'fields', 'evidence', 'report', 'share', 'letter', 'preview', 'backup-key',
  'proof', 'receipt-checks', 'quick-list', 'pay-journal-list', 'result-journal-list',
];

function clearOrder() {
  for (const id of ORDER_PARTS) $(id).replaceChildren();
  $('evidence').hidden = true;
  $('evidence').open = false;
  $('quick-check').hidden = true;
  $('quick-check').open = false;
  $('review-quick-note').hidden = true;
  $('review-quick-note').textContent = '';
  $('pay-journal').hidden = true;
  $('result-journal').hidden = true;
  $('storage-warning').hidden = true;
  $('journey-current').textContent = '';
  $('receipt').hidden = true;
  $('receipt-limits').open = false;
  $('proof').hidden = true;
  $('cost').hidden = true;
  $('cost').textContent = '';
  $('backup-provider-note').hidden = true;
  $('backup-provider-note').textContent = '';
  $('refund-address').value = '';
  $('refund-hint').hidden = true;
  $('refund-hint').textContent = '';
  $('hide-word').value = '';
  $('reset-redaction').hidden = true;
  $('to-letter').hidden = true;
  $('erase-now').hidden = true;
  $('erased-note').hidden = true;
  $('to-share').hidden = true;
  $('to-share').setAttribute('aria-expanded', 'false');
  $('to-diff').hidden = true;
  $('to-diff').setAttribute('aria-expanded', 'false');
  $('share').hidden = true;
  $('result-diff-wrap').hidden = true;
  resultDiff?.reset();
  orderSourceText = '';
  $('shared-note').hidden = true;
  $('wallet-link').removeAttribute('href');
}

function renderPayment() {
  if (!order.address) return;
  const { address, network } = order;
  // After a payment that was too small, the code and the link ask for the rest.
  const total = safeBigInt(order.zatoshis);
  const missing = total - safeBigInt(status?.receivedZatoshis);
  const zatoshis = missing > 0n ? missing : total;
  const memo = buildMemo(fromBase64Url(order.key));
  const uri = buildPaymentUri({ address, zatoshis, memo, network });
  const amount = formatZec(zatoshis);
  $('qr').replaceChildren(drawQr(uri));
  $('wallet-link').href = uri;
  $('fields').replaceChildren(
    ...copyField('amount', amount, `${amount} ${network === 'test' ? 'TAZ' : 'ZEC'}`, 'large'),
    ...copyField('address', address),
    ...copyField('memo', memo),
    ...copyField('paymentLink', uri),
  );
  renderEvidence($('evidence'), { order, t, kindLabel, element });
}

// For visitors without a testnet wallet: we pay for our own example contract.
function renderDemo() {
  const { state, demo } = status;
  const possible = order.isExample && info?.demoPayment && ['waiting', 'offline'].includes(state);
  $('demo').hidden = !possible && !(demo === 'sending' && state === 'waiting');
  $('demo-pay').hidden = demo === 'sending' || demo === 'sent';
  $('demo-status').hidden = !demo;
  $('demo-status').textContent = demo ? t(`demo_${demo}`) : '';
}

async function payDemo() {
  const id = order?.id;
  if (!id) return;
  $('demo-pay').disabled = true;
  // The key leaves this browser for our server right here; remember that even if the server sleeps later.
  order.demoPaid = true;
  saveOrder();
  try {
    const ask = () => api('POST', '/demo-payment', { id, memo: buildMemo(fromBase64Url(order.key)) });
    let reply;
    try {
      reply = await ask();
    } catch (error) {
      // A restart may have taken the document's memory key, or a wiped disk the whole
      // order. This tab can bring either back, and then asks once more.
      const lost = error.message === 'needs_document' || error.status === 404;
      const back = lost && (error.status === 404
        ? await bringBack()
        : await sendDocumentAgain(await deriveErasePassword(fromBase64Url(order.key))));
      if (!back || order?.id !== id) throw error;
      reply = await ask();
    }
    if (order?.id !== id) return;
    status = { ...status, demo: reply.demo };
  } catch (error) {
    if (order?.id !== id) return;
    const limited = error.status === 429 || error.message === 'limit_reached';
    status = { ...status, demo: limited ? 'limit' : 'failed' };
  } finally {
    $('demo-pay').disabled = false;
  }
  renderStatus();
}

// Amounts with their unit. An order opened with a memo does not know its network.
const inCoins = (zatoshis) =>
  `${formatZec(safeBigInt(zatoshis))} ${(order.network ?? info?.network) === 'main' ? 'ZEC' : 'TAZ'}`;

// Validates the refund address locally so a transparent or wrong-network address
// never leaves the browser.
function refundNetwork() {
  return order?.network ?? info?.network ?? 'test';
}

function formatPools(receivers) {
  const names = [];
  if (receivers.includes('orchard')) names.push('Orchard');
  if (receivers.includes('sapling')) names.push('Sapling');
  if (receivers.includes('p2pkh') || receivers.includes('p2sh')) names.push(t('poolTransparent'));
  return names.join(' + ');
}

function refundAlertFor(kind, network) {
  const prefix = network === 'main' ? 'u1…' : 'utest1…';
  if (kind === 'transparent') return ['refundTransparent', { prefix }];
  if (kind === 'wrong_network') return ['refundWrongNetwork', { prefix }];
  if (kind === 'bad_checksum') return ['refundBadChecksum', {}];
  return ['refundBadAddress', {}];
}

function updateRefundHint() {
  const hint = $('refund-hint');
  const address = $('refund-address').value.trim();
  if (!address || $('refund-form').hidden) {
    hint.hidden = true;
    hint.textContent = '';
    return;
  }
  const network = refundNetwork();
  const checked = inspectAddress(address, network);
  if (checked.status === 'ok') {
    hint.dataset.tone = 'good';
    hint.textContent = t('refundAddressOk', { pools: formatPools(checked.receivers) });
  } else if (checked.status === 'sapling_only') {
    const prefix = network === 'main' ? 'u1…' : 'utest1…';
    hint.dataset.tone = 'good';
    hint.textContent = t('refundSaplingNote', { prefix });
  } else {
    const [key, values] = refundAlertFor(checked.status, network);
    hint.dataset.tone = 'problem';
    hint.textContent = t(key, values);
  }
  hint.hidden = false;
}

// Money that arrived and did not buy a review can go back.
function renderRefund() {
  const { refund, refundableZatoshis = '0' } = status;
  const possible = Boolean(info?.refunds) && safeBigInt(refundableZatoshis) > 0n;
  $('refund').hidden = !possible && !refund;
  $('refund-form').hidden = !possible;
  $('refund-help').textContent = t('refundHelp', { back: inCoins(refundableZatoshis) });
  $('refund-address').placeholder = refundNetwork() === 'main' ? 'u1…' : 'utest1…';
  $('refund-status').hidden = !refund;
  $('refund-status').textContent = refund
    ? t(`refund_${refund.status}`, { back: refund.zatoshis ? inCoins(refund.zatoshis) : t('refundMoney'), txid: refund.txid ?? '' })
    : '';
  updateRefundHint();
}

async function askRefund() {
  const id = order?.id;
  if (!id) return;
  const address = $('refund-address').value.trim();
  const network = refundNetwork();
  const checked = inspectAddress(address, network);
  if (checked.status !== 'ok' && checked.status !== 'sapling_only') {
    const [key, values] = refundAlertFor(checked.status, network);
    updateRefundHint();
    return showAlert(key, values);
  }
  const canonicalAddress = address.toLowerCase();
  clearTimeout(pollTimer);
  $('refund-send').disabled = true;
  try {
    const password = await deriveErasePassword(fromBase64Url(order.key));
    const next = await api('POST', `/orders/${id}/refund`, { password, address: canonicalAddress });
    if (order?.id !== id) return;
    status = next;
    $('refund-address').value = '';
    updateRefundHint();
    showAlert(null);
    poll();
  } catch (error) {
    if (order?.id !== id) return;
    const alerts = { bad_address: 'refundBadAddress', limit_reached: 'refundLimit', too_large: 'refundTooLarge' };
    showAlert(Object.hasOwn(alerts, error.message) ? alerts[error.message] : 'errorServer');
  } finally {
    $('refund-send').disabled = false;
  }
  if (order?.id === id) renderStatus();
}

function renderJourney(slow) {
  const { state, demo } = status;
  const problem = PROBLEMS.has(state) || state === 'refund';
  const confirmed = ['paid', 'delayed'].includes(state);
  const seen = state === 'seen' || confirmed;

  let activeTitle = '';
  let activeNote = '';
  const titleKeys = ['', 'journey1Title', 'journey2Title', 'journey3Title', 'journey4Title'];
  const set = (index, tone, noteKey) => {
    const item = $(`journey-${index}`);
    item.dataset.state = tone;
    const note = t(noteKey);
    $(`journey-${index}-note`).textContent = note;
    if (tone === 'active' || tone === 'problem') {
      activeTitle = t(titleKeys[index]);
      activeNote = note;
    }
  };

  set(1, 'done', order.demoPaid ? 'journey1Demo' : 'journey1Locked');
  if (problem) {
    set(2, 'problem', 'journey2Problem');
    set(3, 'todo', 'journey3Wait');
    set(4, 'todo', 'journey4Wait');
  } else {
    set(2, seen ? 'done' : 'active', seen ? 'journey2Done' : demo === 'sending' ? 'journey2Sending' : 'journey2Wait');
    set(
      3,
      confirmed ? 'done' : state === 'seen' ? 'active' : 'todo',
      confirmed ? 'journey3Done' : state === 'seen' ? (slow ? 'journey3Slow' : 'journey3Active') : 'journey3Wait',
    );
    set(
      4,
      confirmed ? 'active' : 'todo',
      state === 'delayed' ? 'journey4Delayed' : confirmed ? 'journey4Active' : 'journey4Wait',
    );
  }
  const current = $('journey-current');
  current.dataset.state = problem ? 'problem' : 'active';
  current.textContent = activeTitle ? `${activeTitle}: ${activeNote}` : '';
}

function renderJournal(box, list, { times, block, txids, sealedAt = null, demoPaid = false, recorded = false }) {
  const network = order?.network ?? info?.network ?? null;
  const events = buildJournalEvents({ times, block, txids, network, sealedAt });
  box.hidden = events.length === 0;
  if (events.length === 0) {
    list.replaceChildren();
    return;
  }
  const rows = events.map((event) => {
    let label = '';
    if (event.kind === 'created') label = t(demoPaid ? 'journalCreatedDemo' : 'journalCreated');
    else if (event.kind === 'seen') label = t('journalSeen');
    else if (event.kind === 'paid') {
      const formatted = formatBlock(event.block);
      label = formatted ? t('journalPaidBlock', { block: formatted }) : t('journalPaidNoBlock');
    } else if (event.kind === 'answered') {
      label = t(recorded ? 'journalAnsweredRecorded' : 'journalAnswered');
    }
    const text = element('span', { className: 'journal-text', textContent: label });
    for (const txid of event.txids) {
      text.append(
        ' · ',
        element('a', {
          href: EXPLORER + txid,
          target: '_blank',
          rel: 'noreferrer',
          className: 'journal-link',
          textContent: `${txid.slice(0, 12)} (${t('journalExplorer')})`,
        }),
      );
    }
    const item = element(
      'li',
      {},
      element('time', { className: 'journal-time', textContent: formatClock(event.time) }),
      text,
    );
    item.dataset.kind = event.kind;
    return item;
  });
  list.replaceChildren(...rows);
}

function renderStatus() {
  const { state, reason } = status;
  const now = monotonicNow();
  if (state === 'seen') {
    if (seenSince === null || now < seenSince) seenSince = now;
  } else {
    seenSince = null;
  }
  const slow = seenSince !== null && now - seenSince > SLOW_MS;
  // A restart took the contract's key, and this browser has no copy to send again, for example
  // because the order was opened by its memo. Then nobody is "trying again", and we say so.
  const lost = Boolean(status.needsDocument) && !order.sent && ['underpaid', 'paid', 'delayed'].includes(state);
  $('status').textContent = t(state === 'offline' ? 'offline' : lost ? 'state_document_gone' : slow ? 'state_slow' : `state_${state}`, {
    reason,
    received: inCoins(status.receivedZatoshis),
    total: inCoins(status.zatoshis),
  });
  $('status').dataset.tone = PROBLEMS.has(state) ? 'problem' : state === 'waiting' ? '' : 'good';
  renderJourney(slow);
  updateStorageWarning();
  renderJournal($('pay-journal'), $('pay-journal-list'), {
    times: status.times ?? null,
    block: status.block ?? null,
    txids: status.txids ?? [],
    sealedAt: order?.sealedAt ?? null,
    demoPaid: Boolean(order?.demoPaid),
  });
  // Our own example was reviewed earlier, so there is something to read meanwhile.
  $('meanwhile').hidden = state !== 'delayed' || !order.isExample;
  $('meanwhile-link').href = `?example=${language}`;
  $('payment').hidden = !PAYABLE.has(state) || !order.address;
  // Once the money is on its way, one click must not throw the answer away.
  $('cancel').hidden = ['seen', 'paid', 'delayed'].includes(state) || status.refund?.status === 'sending';
  renderDemo();
  renderRefund();
  updateAiDown();
}

// Offline bearer-key verification before touching the server: derives the
// public order id and erasure fingerprint from a SYBYR1 memo or ZIP-321 URI.
async function updateRecoverPreview() {
  const seq = ++inspectSeq;
  const preview = $('recover-preview');
  const raw = $('recover-memo').value.trim();
  if (!raw) {
    preview.hidden = true;
    preview.replaceChildren();
    return;
  }
  const inspected = await inspectAccessKey(raw);
  if (seq !== inspectSeq) return;
  if (!inspected) {
    preview.dataset.tone = 'problem';
    preview.replaceChildren(element('p', { textContent: t('keyInspectInvalid') }));
    preview.hidden = false;
    return;
  }
  const rows = [
    element('dt', { textContent: t('sentId') }),
    element('dd', {}, element('code', { textContent: inspected.orderId })),
    element('dt', { textContent: t('sentErase') }),
    element('dd', {}, element('code', { textContent: inspected.eraseHash })),
  ];
  if (inspected.source === 'uri' && inspected.uri?.addressInfo) {
    const addr = inspected.uri.addressInfo;
    const netLabel = addr.network === 'main' ? 'mainnet' : addr.network === 'test' ? 'testnet' : null;
    let summary = null;
    if (addr.checksumOk && (addr.hasOrchard || addr.hasSapling)) {
      const pools = formatPools(addr.receivers);
      const spec = addr.kind === 'unified' ? `ZIP-316 · ${pools}` : pools;
      summary = [spec, netLabel].filter(Boolean).join(' · ');
    } else if (addr.status === 'bad_checksum') {
      summary = t('keyInspectAddressBad');
    } else if (addr.status === 'transparent') {
      summary = [t('poolTransparent'), netLabel].filter(Boolean).join(' · ');
    }
    if (summary) {
      rows.push(
        element('dt', { textContent: t('keyInspectAddress') }),
        element('dd', {}, element('code', { textContent: summary })),
      );
    }
  }
  if (inspected.source === 'uri' && inspected.uri?.zatoshis !== null) {
    const unit = inspected.uri.network === 'main' ? 'ZEC' : 'TAZ';
    rows.push(
      element('dt', { textContent: t('amount') }),
      element('dd', {}, element('code', { textContent: `${formatZec(inspected.uri.zatoshis)} ${unit}` })),
    );
  }
  preview.dataset.tone = 'good';
  preview.replaceChildren(
    element('p', {
      className: 'key-preview-title',
      textContent: t(inspected.source === 'uri' ? 'keyInspectUri' : 'keyInspectOk', { bytes: inspected.memoBytes }),
    }),
    element('dl', {}, ...rows),
    element('p', { className: 'note', textContent: t('keyInspectOffline') }),
  );
  preview.hidden = false;
}

// The memo stays in the customer's wallet after the payment, so it opens the
// answer again from any browser, for as long as the server keeps it.
async function recoverOrder() {
  const extracted = extractAccessKey($('recover-memo').value);
  if (!extracted) return showAlert('errorMemo');
  const { key } = extracted;
  exampleSeq += 1;
  shareSeq += 1;
  $('recover-open').disabled = true;
  try {
    clearOrder();
    order = { id: await deriveOrderId(key), key: toBase64Url(key), entries: [] };
    status = { state: 'waiting' };
    $('recover-memo').value = '';
    updateRecoverPreview();
    // Ask the server before showing the payment step, so a finished review opens straight away.
    await poll({ showPay: true });
  } finally {
    $('recover-open').disabled = false;
  }
}

// A demo server may lose its disk while it sleeps. This tab still has the
// encrypted order and the server's signature under its address and price.
async function bringBack() {
  if (!order.ticket) return false;
  const { address, zatoshis, createdAt, ticket } = order;
  const restore = { address, zatoshis, createdAt, ticket };
  return sendWrapped('POST', '/orders', order.sent, { restore }).then(
    () => true,
    (error) => error.status === 409 && error.message === 'order_exists',
  );
}

// A restart of the server took the memory key of our document, but kept the order.
// This tab still has the sealed document, so it sends it again: the server checks
// that it is the same one, and that we hold the erase password.
// A server that refuses it three times will refuse it again: then we stop asking, and
// the order takes the usual way to a refund. A lost connection does not count.
const MAX_REFUSED_RESENDS = 3;
const resending = new Map(); // order id -> in-flight promise
const refusedResends = new Map(); // order id -> refusals
async function sendDocumentAgain(password) {
  if (!order?.sent) return false;
  const { id, sent } = order;
  if ((refusedResends.get(id) ?? 0) >= MAX_REFUSED_RESENDS) return false;
  if (!resending.has(id)) {
    const pending = sendWrapped('POST', `/orders/${id}/document`, sent, { password })
      .then(
        () => {
          refusedResends.delete(id);
          return true;
        },
        (error) => {
          if (error.status >= 400 && error.status < 500) refusedResends.set(id, (refusedResends.get(id) ?? 0) + 1);
          return false;
        },
      )
      .finally(() => {
        resending.delete(id);
      });
    resending.set(id, pending);
  }
  return resending.get(id);
}

async function poll({ showPay = false } = {}) {
  clearTimeout(pollTimer);
  const { id, key } = order;
  try {
    // In a header, because addresses may be logged. Without it the server keeps the transaction to itself.
    const password = await deriveErasePassword(fromBase64Url(key));
    const answer = await api('GET', `/orders/${id}`, null, undefined, password);
    if (order?.id !== id) return; // Cancelled while we were asking.
    if (answer.demo && !order.demoPaid) {
      order.demoPaid = true;
      saveOrder();
    }
    if (answer.state === 'done') {
      order.txids = validTxids(answer.txids);
      order.times = answer.times ?? null;
      order.block = answer.block ?? null;
      order.done = true;
      saveOrder();
      review = JSON.parse(await unseal(fromBase64Url(key), 'answer', fromBase64Url(answer.answer)));
      activeSeverity = null;
      status = null;
      renderReview();
      showStep('result');
      loadInfo();
      return;
    }
    if (answer.needsDocument) await sendDocumentAgain(password);
    if (order?.id !== id) return;
    const received = status?.receivedZatoshis ?? '0';
    status = answer;
    if (answer.receivedZatoshis !== received) renderPayment();
    if (!info) loadInfo();
  } catch (error) {
    if (order?.id !== id) return;
    const restored = error.status === 404 && (await bringBack());
    if (order?.id !== id) return;
    status = { state: restored ? 'waiting' : error.status === 404 ? 'lost' : 'offline' };
  }
  renderStatus();
  if (showPay) showStep('pay');
  const over = ['failed', 'lost'].includes(status.state) || (status.state === 'refund' && status.refund?.status !== 'sending');
  if (!over) pollTimer = setTimeout(poll, POLL_MS);
}

// ---- step 4: the answer ----

const formatPlaceholders = (text) =>
  text.replace(/\[(\p{L}+)_(\d+)\]/gu, (token, kind, number) =>
    Object.hasOwn(TEXTS[language].kinds, kind) ? `[${kindLabel(kind)} ${number}]` : token,
  );

const showRedacted = (text) => formatPlaceholders(text);

const showRestored = (text) => formatPlaceholders(restore(text, order?.entries ?? []));

function renderReportBody() {
  const show = showRestored;
  const levels = ['high', 'medium', 'low']
    .map((level) => [level, review.findings.filter((finding) => finding.severity === level).length])
    .filter(([, count]) => count > 0);
  if (activeSeverity && !levels.some(([level]) => level === activeSeverity)) activeSeverity = null;

  const tally = element('ul', { className: 'tally' });
  const filterable = levels.length > 1;
  if (filterable) {
    const all = element('button', { type: 'button', className: 'tally-filter', textContent: t('filterAll', { n: review.findings.length }) });
    all.setAttribute('aria-pressed', String(activeSeverity === null));
    all.addEventListener('click', () => {
      activeSeverity = null;
      renderReportBody();
    });
    tally.append(element('li', { className: 'tally-item' }, all));
  }
  for (const [level, count] of levels) {
    if (filterable) {
      const button = element('button', { type: 'button', className: 'tally-filter', textContent: `${t(level)}: ${count}` });
      button.dataset.level = level;
      button.setAttribute('aria-pressed', String(activeSeverity === level));
      button.addEventListener('click', () => {
        activeSeverity = activeSeverity === level ? null : level;
        renderReportBody();
      });
      tally.append(element('li', { className: 'tally-item' }, button));
    } else {
      const item = element('li', { textContent: `${t(level)}: ${count}` });
      item.dataset.level = level;
      tally.append(item);
    }
  }

  const visibleFindings = activeSeverity
    ? review.findings.filter((finding) => finding.severity === activeSeverity)
    : review.findings;
  const findings = element('ol', { className: 'findings' });
  for (const { severity, quote, problem, suggestion } of visibleFindings) {
    const item = element(
      'li',
      { className: 'finding' },
      element('span', { className: 'level', textContent: t(severity) }),
      element('blockquote', {}, element('mark', { textContent: show(quote) })),
      element('p', { textContent: show(problem) }),
      element('p', { className: 'ask' }, element('strong', { textContent: `${t('suggestion')}: ` }), show(suggestion)),
    );
    item.dataset.level = severity;
    findings.append(item);
  }

  const parts = [
    element('h3', { textContent: show(review.documentType) }),
    element('p', { className: 'summary', textContent: show(review.summary) }),
  ];
  if (!review.isContract) parts.push(element('p', { className: 'alert', textContent: t('notContract') }));
  if (review.findings.length > 0) parts.push(tally, findings);
  else if (order?.shared) parts.push(element('p', { textContent: t('sharedNoFindings') }));
  else if (review.isContract) parts.push(element('p', { textContent: t('noFindings') }));
  if (review.missing.length > 0) {
    const items = review.missing.map((text) => element('li', { textContent: show(text) }));
    parts.push(element('h3', { textContent: t('missing') }), element('ul', {}, ...items));
  }
  $('report').replaceChildren(...parts);
}

function renderSharePanel() {
  renderShare($('share'), {
    review,
    totalFindings: Math.max(review.findings.length, order?.sharedTotal ?? 0),
    // Only when the review mentions some of the hidden values at all.
    hasHiddenNames: (order?.entries ?? []).some(({ token }) => JSON.stringify(review).includes(token)),
    showRedacted,
    showRestored,
    language,
    baseUrl: location.href ?? 'https://sybyr.onrender.com/',
    copyText,
    t,
    element,
  });
}

const isBackupReview = () => Boolean(review?.provider && review.provider !== 'Overpay' && !review.recorded);

function renderReview() {
  renderReportBody();
  $('to-letter').hidden = review.findings.length === 0;
  $('to-share').hidden = false;
  $('to-diff').hidden = false;
  $('recovered-note').hidden = Boolean(order.address || order.saved || order.shared);
  $('example-note').hidden = !order.saved;
  // The AI was away, and the server gave the answer it had to our own example.
  const recorded = /^\d{4}-\d\d-\d\d$/.test(review.recorded ?? '') ? review.recorded.split('-').reverse().join('.') : null;
  $('recorded-note').hidden = !recorded;
  $('recorded-note').textContent = recorded ? t('recordedNote', { date: recorded }) : '';
  const backupUsed = isBackupReview();
  $('backup-provider-note').hidden = !backupUsed;
  $('backup-provider-note').textContent = backupUsed
    ? t('backupProviderNote', { model: review.model, provider: review.provider })
    : '';
  const sharedNote = $('shared-note');
  sharedNote.hidden = !order.shared;
  if (order.shared) {
    const total = order.sharedTotal ?? review.findings.length;
    sharedNote.textContent =
      total > review.findings.length
        ? t('sharedNotePartial', { shown: review.findings.length, total })
        : t('sharedNote');
  }
  // The memo opens the review again in any browser. Who paid from our wallet has
  // no wallet history to take it from.
  $('backup').hidden = !order.address || Boolean(order.erased);
  $('erase-now').hidden = Boolean(order.saved || order.shared || order.erased);
  $('erased-note').hidden = !order.erased;
  if (order.address) $('backup-key').replaceChildren(...copyField('memo', buildMemo(fromBase64Url(order.key))));
  renderReviewInfo();
  if (!$('share').hidden) renderSharePanel();
  if (!$('result-diff-wrap').hidden) resultDiff?.refresh();
  renderLetter($('letter'), { findings: review.findings, show: showRestored, t, element });
}

// Updates only the pieces that depend on /api/info, so a slow refresh never
// discards what the customer edited in the letter or selected in the report.
function renderReviewInfo() {
  const txids = validTxids(order.txids);
  $('proof').hidden = info?.network !== 'test' || txids.length === 0;
  $('proof').replaceChildren(
    t('proof'),
    ...txids.flatMap((txid) => [
      ' ',
      element('a', { href: EXPLORER + txid, target: '_blank', rel: 'noreferrer', textContent: txid.slice(0, 12) }),
    ]),
  );
  const backupUsed = isBackupReview();
  // Backup reviews were not bought through Overpay, so never display Overpay cost for them.
  $('cost').hidden = backupUsed || !review.costCents;
  if (backupUsed) {
    $('cost').textContent = '';
  } else {
    const cost = ((review.costCents ?? 0) / 100).toFixed(2);
    const tenge = info?.tenge ?? 500;
    const ratio = info?.priceCents && review.costCents ? Math.round(info.priceCents / review.costCents) : 0;
    if (ratio >= 2) {
      $('cost').textContent = t(info?.network === 'test' ? 'costMarginTest' : 'costMargin', {
        cost,
        model: review.model,
        tenge,
        priceUsd: (info.priceCents / 100).toFixed(2),
        ratio,
      });
    } else {
      $('cost').textContent = t('cost', { cost, model: review.model, tenge });
    }
  }
  // Pre-saved examples and shared copies have no real server payment to certify.
  $('receipt').hidden = Boolean(order.saved || order.shared);
  if (!$('receipt').hidden) {
    const entries = Array.isArray(order.entries) ? order.entries : [];
    const privacyLine = order.address
      ? entries.length > 0
        ? t('receiptHidden', {
            n: entries.length,
            kinds: countKinds(entries).map(([kind, n]) => `${kindLabel(kind)}: ${n}`).join(', '),
          })
        : t('receiptNoHidden')
      : t('receiptRecovered');
    const keyLine = order.demoPaid
      ? t('receiptKeyDemo')
      : order.address
        ? t('receiptKeyMemo')
        : t('receiptKeyRecovered');
    const keySource = order.demoPaid ? 'warn' : 'zcash';
    const keyBadge = order.demoPaid ? 'trustDemoServer' : 'trustZcash';
    const receiptRow = (text, source, badgeKey) => {
      const badge = element('span', { className: 'trust-badge', textContent: t(badgeKey) });
      badge.dataset.source = source;
      const item = element('li', {}, element('span', { className: 'receipt-text', textContent: text }), ' ', badge);
      item.dataset.source = source;
      return item;
    };
    const checks = [
      receiptRow(privacyLine, 'browser', 'trustBrowser'),
      receiptRow(keyLine, keySource, keyBadge),
      receiptRow(t('receiptErased'), 'server', 'trustServer'),
    ];
    if (backupUsed) {
      checks.push(receiptRow(t('backupProviderNote', { model: review.model, provider: review.provider }), 'warn', 'trustBackupAi'));
    }
    $('receipt-checks').replaceChildren(...checks);
    $('receipt-limit-ai').textContent = backupUsed
      ? t('receiptLimitAiBackup', { provider: review.provider, model: review.model })
      : t('receiptLimitAi');
    renderJournal($('result-journal'), $('result-journal-list'), {
      times: order.times ?? null,
      block: order.block ?? null,
      txids: order.txids ?? [],
      sealedAt: order.sealedAt ?? null,
      demoPaid: Boolean(order.demoPaid),
      recorded: Boolean(review.recorded),
    });
  } else {
    $('result-journal').hidden = true;
    $('result-journal-list').replaceChildren();
  }
}

// A review of our example that the AI wrote earlier, for a look without paying.
async function showExample() {
  const seq = ++exampleSeq;
  shareSeq += 1;
  const lang = language;
  const file = async (name) => {
    const response = await fetch(`/samples/${name}`);
    if (!response.ok) throw new Error(`No ${name}`);
    return response;
  };
  $('see-example').disabled = true;
  $('hero-example').disabled = true;
  $('ai-down-example').disabled = true;
  try {
    const [sourceResponse, reviewResponse] = await Promise.all([
      file(`${EXAMPLES[lang]}.txt`),
      file(`review-${lang}.json`),
    ]);
    const [sourceText, reviewJson] = await Promise.all([sourceResponse.text(), reviewResponse.json()]);
    if (seq !== exampleSeq) return;
    review = reviewJson;
    activeSeverity = null;
    clearOrder();
    orderSourceText = sourceText.trim();
    order = { entries: redact(orderSourceText).entries, saved: true };
    renderReview();
    showStep('result');
  } catch {
    if (seq === exampleSeq) showAlert('errorServer');
  } finally {
    if (seq === exampleSeq) {
      $('see-example').disabled = false;
      $('hero-example').disabled = false;
      $('ai-down-example').disabled = false;
    }
  }
}

async function openShared(hash) {
  const seq = ++shareSeq;
  const decoded = await decodeShareFragment(hash);
  if (seq !== shareSeq) return false;
  if (!decoded) {
    showAlert('shareInvalid');
    return false;
  }
  placing?.abort();
  clearTimeout(pollTimer);
  abandonLoads();
  clearOrder();
  review = decoded.review;
  activeSeverity = null;
  status = null;
  order = { entries: [], shared: true, sharedTotal: decoded.totalFindings };
  if (decoded.language && Object.hasOwn(TEXTS, decoded.language) && decoded.language !== language) {
    setLanguage(decoded.language);
  } else {
    renderReview();
  }
  showStep('result');
  return true;
}

// Erases the order here and on the server.
async function discard() {
  shareSeq += 1;
  clearTimeout(pollTimer);
  abandonLoads();
  const wasShared = Boolean(order?.shared);
  const { id, key } = order ?? {};
  order = null;
  review = null;
  activeSeverity = null;
  status = null;
  redacted = null;
  quickFindings = [];
  if (!wasShared) removeSavedOrder();
  if (wasShared && (location.hash ?? '').startsWith('#share=')) {
    globalThis.history?.replaceState?.(null, '', `${location.pathname ?? '/'}${location.search ?? ''}`);
  }
  $('source').value = '';
  updateLiveRedact();
  writeDiff?.reset();
  $('compare-versions').open = false;
  clearOrder();
  showStep('write');
  if (!isSecureContext) {
    showAlert('errorInsecure');
    $('to-review').disabled = true;
  }
  if (!id) return;
  const password = await deriveErasePassword(fromBase64Url(key));
  await api('DELETE', `/orders/${id}`, { password }).catch(() => {});
}

// The answer stays on the server for a day, so that the memo opens it elsewhere. Who does
// not need that can shorten the day to a moment. The review stays on this page, and the tab
// forgets the order too: its hidden names and its key would open nothing any more.
async function eraseNow() {
  const { id, key } = order ?? {};
  if (!id || !review || order.saved || order.shared) return;
  $('erase-now').disabled = true;
  showAlert(null);
  try {
    const password = await deriveErasePassword(fromBase64Url(key));
    await api('DELETE', `/orders/${id}`, { password }).catch((error) => {
      if (error.status !== 404) throw error; // Already gone is what was asked for.
    });
    if (order?.id !== id) return;
    order.erased = true;
    removeSavedOrder();
    renderReview();
  } catch {
    if (order?.id === id) showAlert('errorErase');
  } finally {
    $('erase-now').disabled = false;
  }
}

// ---- start ----

for (const button of document.querySelectorAll('[data-language]')) {
  button.addEventListener('click', () => setLanguage(button.dataset.language));
}
fourViews = createFourViews({ $, t, kindLabel });
writeDiff = mountVersionDiff($('write-diff'), {
  idPrefix: 'write-diff',
  getBaseText: () => $('source').value,
  readContractFile: extractContractText,
  t,
  reasons: () => TEXTS[language].quickReasons,
  element,
});
resultDiff = mountVersionDiff($('result-diff'), {
  idPrefix: 'result-diff',
  getBaseText: () => orderSourceText,
  readContractFile: extractContractText,
  t,
  reasons: () => TEXTS[language].quickReasons,
  element,
});
cheat = mountCheat({
  $,
  t,
  element,
  getLanguage: () => language,
  getInfo: () => info,
  loadContract: async () => {
    const response = await fetch(`/samples/${EXAMPLES[language]}.txt`);
    if (!response.ok) throw new Error('No example');
    return redact((await response.text()).trim()).text;
  },
});
$('jump-to-form').addEventListener('click', () => {
  $('source').scrollIntoView({ block: 'center' });
  $('source').focus();
});
$('hero-example').addEventListener('click', showExample);
$('ai-down-example').addEventListener('click', showExample);
$('source').addEventListener('input', () => {
  sourceSeq += 1;
  $('open-file').disabled = false;
  $('use-example').disabled = false;
  clearTimeout(liveTimer);
  const delay = $('source').value.length > 15_000 ? 600 : LIVE_REDACT_MS;
  liveTimer = setTimeout(updateLiveRedact, delay);
});
$('source').addEventListener('dragover', (event) => {
  event.preventDefault();
  $('source').classList.toggle('dragging', true);
});
$('source').addEventListener('dragleave', () => $('source').classList.toggle('dragging', false));
$('source').addEventListener('drop', (event) => {
  event.preventDefault();
  $('source').classList.toggle('dragging', false);
  if ($('open-file').disabled) return;
  const [file] = event.dataTransfer?.files ?? [];
  if (file) readFile(file);
});
$('to-review').addEventListener('click', openReview);
$('open-file').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', () => {
  const [file] = $('file').files;
  if (file) readFile(file);
  $('file').value = '';
});
$('use-example').addEventListener('click', async () => {
  const seq = ++sourceSeq;
  const lang = language;
  $('use-example').disabled = true;
  try {
    const response = await fetch(`/samples/${EXAMPLES[lang]}.txt`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    if (seq !== sourceSeq) return;
    $('source').value = text;
    exampleText = redact(text.trim()).text;
    showAlert(null);
    updateLiveRedact();
  } catch {
    if (seq === sourceSeq) showAlert('errorServer');
  } finally {
    if (seq === sourceSeq) $('use-example').disabled = false;
  }
});
$('see-example').addEventListener('click', showExample);
// Prevent clicking the button from collapsing the browser text selection first.
$('hide-selection').addEventListener('mousedown', (event) => event.preventDefault());
$('hide-selection').addEventListener('click', hideSelection);
$('hide-word-add').addEventListener('click', hideTypedWord);
$('hide-word').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    hideTypedWord();
  }
});
$('reset-redaction').addEventListener('click', resetRedaction);
$('back').addEventListener('click', () => showStep('write'));
$('to-payment').addEventListener('click', createOrder);
$('cancel').addEventListener('click', discard);
$('recover-memo').addEventListener('input', updateRecoverPreview);
$('recover-open').addEventListener('click', recoverOrder);
$('demo-pay').addEventListener('click', payDemo);
$('refund-address').addEventListener('input', updateRefundHint);
$('refund-send').addEventListener('click', askRefund);
$('erase-now').addEventListener('click', eraseNow);
$('new-order').addEventListener('click', discard);
$('to-letter').addEventListener('click', () => $('letter').scrollIntoView({ block: 'start' }));
$('to-share').addEventListener('click', () => {
  if (!review) return;
  const opening = $('share').hidden;
  $('share').hidden = !opening;
  $('to-share').setAttribute('aria-expanded', String(opening));
  if (opening) {
    renderSharePanel();
    $('share').scrollIntoView({ block: 'start' });
  }
});
$('to-diff').addEventListener('click', () => {
  if (!review) return;
  const opening = $('result-diff-wrap').hidden;
  $('result-diff-wrap').hidden = !opening;
  $('to-diff').setAttribute('aria-expanded', String(opening));
  if (opening) {
    resultDiff?.refresh();
    $('result-diff-wrap').scrollIntoView({ block: 'start' });
  }
});
addEventListener('hashchange', () => {
  if ((location.hash ?? '').startsWith('#share=')) openShared(location.hash);
});
$('print').addEventListener('click', () => print());
$('copy-report').addEventListener('click', async () => {
  if (!review) return;
  const ok = await copyText(formatReport({ review, show: showRestored, t }));
  clearTimeout(reportCopyTimer);
  if (!ok) {
    showAlert('copyFailed');
    return;
  }
  $('copy-report').textContent = t('copied');
  reportCopyTimer = setTimeout(() => ($('copy-report').textContent = t('copyReport')), 1_500);
});
$('save-report').addEventListener('click', () => {
  if (!review) return;
  const text = formatReport({ review, show: showRestored, t });
  // The byte order mark lets the simplest Windows editors read Cyrillic.
  const url = URL.createObjectURL(new Blob(['\uFEFF', text.replaceAll('\n', '\r\n')], { type: 'text/plain' }));
  element('a', { href: url, download: 'sybyr-review.txt' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});
$('save-receipt-json').addEventListener('click', () => {
  if (!order || !review || order.saved || order.shared) return;
  const receipt = buildReceiptJson({ order, review, info });
  if (review.provider) receipt.ai.provider = review.provider;
  if (isBackupReview()) {
    receipt.ai.costCents = null;
    receipt.ai.note = t('backupProviderNote', { model: review.model, provider: review.provider });
    receipt.limits = receipt.limits.map((line) =>
      line.includes('Overpay')
        ? `${review.provider} (${review.model}) received the redacted contract text directly because Overpay was unavailable.`
        : line,
    );
  }
  const payload = JSON.stringify(receipt, null, 2);
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  element('a', { href: url, download: 'sybyr-receipt.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});

// Paper has no filter buttons, so a printed review must not lose findings.
addEventListener('beforeprint', () => {
  if (!review || !activeSeverity) return;
  activeSeverity = null;
  renderReportBody();
});

// Leaving the tab loses the hidden data, so ask first while an order is open.
addEventListener('beforeunload', (event) => {
  if (order?.address && !review) event.preventDefault();
});

// Hide the static fallback once this module has loaded and started cleanly.
$('no-script').hidden = true;
const preferred = navigator.languages.map((tag) => tag.slice(0, 2)).find((tag) => Object.hasOwn(TEXTS, tag));
// A link such as /?example=en opens a finished review at once.
const example = new URLSearchParams(location.search).get('example');
const hasExample = Boolean(example && Object.hasOwn(EXAMPLES, example));
// A link such as /?lang=kk opens the page in that language, whatever the browser prefers.
const asked = new URLSearchParams(location.search).get('lang');
const linked = asked && Object.hasOwn(TEXTS, asked) ? asked : null;
setLanguage(hasExample ? example : (linked ?? preferred ?? 'ru'));
showStep('write', { focus: false });
loadInfo();
setInterval(() => {
  if (!document.hidden) loadInfo();
}, INFO_MS);

// Browsers allow encryption only on https pages and on localhost.
const saved = readSavedOrder();
const sharedHash = (location.hash ?? '').startsWith('#share=') ? location.hash : null;
if (sharedHash) {
  openShared(sharedHash);
} else if (!isSecureContext) {
  showAlert('errorInsecure');
  $('to-review').disabled = true;
} else if (hasExample) {
  showExample();
} else if (saved) {
  let restored = null;
  try {
    restored = normalizeSavedOrder(JSON.parse(saved));
  } catch {
    restored = null;
  }
  if (restored) {
    order = restored;
    status = { state: 'waiting' };
    if (order.done || !order.address) poll({ showPay: true });
    else openPayment();
  } else {
    removeSavedOrder();
  }
}

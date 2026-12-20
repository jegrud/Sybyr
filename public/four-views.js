// Interactive "One contract, four pairs of eyes" stage for the first screen.
// Runs the real redact() and WebCrypto AES-256-GCM seal() right in the browser
// with a fresh throwaway key so visitors can verify what leaves the device
// without sending anything over the network.

import { buildMemo, createOrderKey, deriveOrderId, seal, toBase64Url } from './shared/envelope.js';
import { redact } from './shared/redact.js';

export const FOUR_VIEWS = ['you', 'server', 'chain', 'ai'];
export const MAX_VIEW_CHARS = 360;
const AUTO_CYCLE_MS = 4_200;
const SEAL_BLOCKS = 16;
const VIEW_TITLES = {
  you: 'viewTitleYou',
  server: 'viewTitleServer',
  chain: 'viewTitleChain',
  ai: 'viewTitleAi',
};
const VIEW_NOTES = {
  you: 'viewNoteYou',
  server: 'viewNoteServer',
  chain: 'viewNoteChain',
  ai: 'viewNoteAi',
};

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

// Flips one visible character in the personal data part so the visitor sees
// AES-256-GCM ciphertext and visual seal completely scramble in one click.
export function mutateExcerpt(text) {
  const digits = /\d{6,}/.exec(text);
  if (digits) {
    const pos = digits.index + digits[0].length - 1;
    const nextDigit = String((Number(text[pos]) + 1) % 10);
    return text.slice(0, pos) + nextDigit + text.slice(pos + 1);
  }
  const letters = /[A-Za-zА-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]{3,}/.exec(text);
  if (letters) {
    const pos = letters.index + letters[0].length - 1;
    const ch = text[pos];
    const swap = ch === 'а' ? 'о' : ch === 'a' ? 'e' : /[a-z]/i.test(ch) ? 'a' : 'а';
    return text.slice(0, pos) + swap + text.slice(pos + 1);
  }
  return `${text.trim()}!`;
}

// Renders highlighted personal spans inside the "You" view without innerHTML.
function renderOriginalText(container, text, entries) {
  container.replaceChildren();
  const values = [...new Set(entries.map((entry) => entry.value).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  if (values.length === 0) {
    container.textContent = text;
    return;
  }
  let index = 0;
  while (index < text.length) {
    let bestPos = -1;
    let bestValue = '';
    for (const value of values) {
      const found = text.indexOf(value, index);
      if (found !== -1 && (bestPos === -1 || found < bestPos)) {
        bestPos = found;
        bestValue = value;
      }
    }
    if (bestPos === -1) {
      container.append(text.slice(index));
      break;
    }
    if (bestPos > index) container.append(text.slice(index, bestPos));
    container.append(element('mark', { className: 'view-pii' }, bestValue));
    index = bestPos + bestValue.length;
  }
}

// Renders black censorship bars matching Step 2 in the "AI after payment" view.
function renderRedactedText(container, redactedText, entries, kindLabel) {
  const byToken = new Map(entries.map((entry) => [entry.token, entry]));
  container.replaceChildren();
  for (const part of redactedText.split(/(\[[\p{Lu}_0-9]+\])/u)) {
    const entry = byToken.get(part);
    if (!entry) {
      if (part) container.append(part);
      continue;
    }
    container.append(element('span', { className: 'bar bar-demo' }, kindLabel(entry.kind)));
  }
}

// Deterministic 16-block visual seal derived directly from real AES-GCM bytes.
function renderSealGrid(container, bytes) {
  container.replaceChildren();
  for (let i = 0; i < SEAL_BLOCKS; i += 1) {
    const byte = bytes ? bytes[i % bytes.length] : 0;
    const tone = byte % 3 === 0 ? 'gold' : byte % 2 === 0 ? 'bright' : 'dim';
    const bit = element('span', { className: 'seal-bit' });
    bit.dataset.tone = tone;
    container.append(bit);
  }
}

export function createFourViews({ $, t, kindLabel }) {
  const demoKey = createOrderKey();
  const demoMemo = buildMemo(demoKey);
  let activeView = 'you';
  let customEdited = false;
  let userTouched = false;
  let visible = true;
  let cycleTimer = null;
  let computeSeq = 0;
  let state = {
    text: '',
    redactedText: '',
    entries: [],
    sealed: '',
    sealedBytes: null,
    sealedFor: '',
    orderId: '',
    cryptoReady: Boolean(globalThis.isSecureContext && globalThis.crypto?.subtle),
  };

  function tabNode(view) {
    return $(`view-tab-${view}`);
  }

  function routeNode(view) {
    return $(`route-${view}`);
  }

  function stopAuto() {
    clearTimeout(cycleTimer);
    cycleTimer = null;
  }

  function scheduleAuto() {
    stopAuto();
    if (userTouched || !visible) return;
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    cycleTimer = setTimeout(() => {
      if (userTouched || !visible) return;
      const next = FOUR_VIEWS[(FOUR_VIEWS.indexOf(activeView) + 1) % FOUR_VIEWS.length];
      selectView(next, { fromUser: false });
      scheduleAuto();
    }, AUTO_CYCLE_MS);
  }

  function renderStage() {
    const stage = $('view-stage');
    stage.dataset.view = activeView;
    $('four-views').dataset.view = activeView;
    $('view-panel').setAttribute('aria-labelledby', `view-tab-${activeView}`);

    for (const view of FOUR_VIEWS) {
      const selected = view === activeView;
      const tab = tabNode(view);
      tab.setAttribute('aria-selected', String(selected));
      tab.setAttribute('tabindex', selected ? '0' : '-1');
      routeNode(view).dataset.active = String(selected);
    }

    $('view-stage-title').textContent = t(VIEW_TITLES[activeView]);
    $('view-stage-note').textContent = t(VIEW_NOTES[activeView], { n: state.entries.length });

    const body = $('view-body');
    const cipherBar = $('view-cipher-meta');
    const sealGrid = $('view-seal-grid');
    const tag = $('view-live-tag');

    if (state.sealed) {
      tag.textContent = `AES-GCM: ${state.sealed.slice(0, 12)}…`;
      tag.hidden = false;
    } else {
      tag.hidden = true;
    }

    if (activeView === 'you') {
      cipherBar.hidden = true;
      sealGrid.hidden = true;
      renderOriginalText(body, state.text, state.entries);
    } else if (activeView === 'server') {
      cipherBar.hidden = false;
      sealGrid.hidden = false;
      renderSealGrid(sealGrid, state.sealedBytes);
      if (state.sealed) {
        body.replaceChildren(
          element('code', { className: 'view-cipher' }, `${state.sealed.slice(0, 148)}…`),
        );
        $('view-cipher-id').textContent = t('viewServerMeta', {
          id: state.orderId,
          bytes: state.sealedBytes?.length ?? 0,
        });
      } else if (!state.cryptoReady) {
        body.textContent = t('viewNeedHttps');
        $('view-cipher-id').textContent = '';
      } else {
        body.replaceChildren(element('code', { className: 'view-cipher' }, '…'));
        $('view-cipher-id').textContent = '';
      }
    } else if (activeView === 'chain') {
      cipherBar.hidden = true;
      sealGrid.hidden = true;
      const rows = [
        [t('viewChainPool'), 'Ironwood (shielded)'],
        [t('viewChainFrom'), t('viewChainHidden')],
        [t('viewChainTo'), t('viewChainHidden')],
        [t('viewChainAmount'), t('viewChainHidden')],
        [t('viewChainMemo'), t('viewChainMemoHidden', { bytes: demoMemo.length })],
      ];
      const dl = element('dl', { className: 'view-chain-list' });
      for (const [label, value] of rows) {
        dl.append(element('dt', {}, label), element('dd', {}, value));
      }
      body.replaceChildren(dl);
    } else {
      cipherBar.hidden = true;
      sealGrid.hidden = true;
      renderRedactedText(body, state.redactedText, state.entries, kindLabel);
    }
  }

  async function recompute(text) {
    const seq = ++computeSeq;
    const bounded = String(text ?? '').slice(0, MAX_VIEW_CHARS);
    const cleanInput = bounded.trim() || t('viewDefaultText');
    const result = redact(cleanInput);
    state.text = cleanInput;
    state.redactedText = result.text;
    state.entries = result.entries;

    // Render language labels and text views at once instead of waiting for WebCrypto.
    if (state.text === state.sealedFor && state.sealed) {
      renderStage();
      return;
    }
    renderStage();

    if (state.cryptoReady) {
      try {
        const [orderId, sealedBytes] = await Promise.all([
          state.orderId ? Promise.resolve(state.orderId) : deriveOrderId(demoKey),
          seal(demoKey, 'document', result.text),
        ]);
        if (seq !== computeSeq) return;
        state.orderId = orderId;
        state.sealedBytes = sealedBytes;
        state.sealed = toBase64Url(sealedBytes);
        state.sealedFor = cleanInput;
      } catch {
        if (seq !== computeSeq) return;
        state.cryptoReady = false;
        state.sealed = '';
        state.sealedBytes = null;
        state.sealedFor = '';
      }
      renderStage();
    }
  }

  function selectView(view, { fromUser = true } = {}) {
    if (!FOUR_VIEWS.includes(view)) return;
    if (fromUser) {
      userTouched = true;
      stopAuto();
    }
    if (view === activeView) return;
    activeView = view;
    renderStage();
  }

  // Wire tabs with mouse + full roving-tabindex keyboard support.
  for (const view of FOUR_VIEWS) {
    const tab = tabNode(view);
    tab.addEventListener('click', () => selectView(view, { fromUser: true }));
    tab.addEventListener('keydown', (event) => {
      const idx = FOUR_VIEWS.indexOf(view);
      let next = null;
      if (event.key === 'ArrowRight') next = FOUR_VIEWS[(idx + 1) % FOUR_VIEWS.length];
      else if (event.key === 'ArrowLeft') next = FOUR_VIEWS[(idx - 1 + FOUR_VIEWS.length) % FOUR_VIEWS.length];
      else if (event.key === 'Home') next = FOUR_VIEWS[0];
      else if (event.key === 'End') next = FOUR_VIEWS[FOUR_VIEWS.length - 1];
      if (!next) return;
      event.preventDefault();
      selectView(next, { fromUser: true });
      tabNode(next).focus();
    });
  }

  $('view-input').addEventListener('input', () => {
    userTouched = true;
    customEdited = true;
    stopAuto();
    if ($('view-input').value.length > MAX_VIEW_CHARS) {
      $('view-input').value = $('view-input').value.slice(0, MAX_VIEW_CHARS);
    }
    recompute($('view-input').value);
  });

  $('view-mutate').addEventListener('click', () => {
    userTouched = true;
    customEdited = true;
    stopAuto();
    const base = ($('view-input').value || state.text).slice(0, MAX_VIEW_CHARS);
    const mutated = mutateExcerpt(base).slice(0, MAX_VIEW_CHARS);
    $('view-input').value = mutated;
    // If looking at the shielded chain ledger, jump to ciphertext so the avalanche is obvious.
    if (activeView === 'chain') activeView = 'server';
    recompute(mutated);
  });

  return {
    refreshLanguage() {
      if (!customEdited) {
        $('view-input').value = t('viewDefaultText');
      }
      $('view-input').placeholder = t('viewInputPlaceholder');
      recompute($('view-input').value || t('viewDefaultText'));
    },
    setVisible(isVisible) {
      visible = isVisible;
      if (visible) scheduleAuto();
      else stopAuto();
    },
    selectView,
  };
}

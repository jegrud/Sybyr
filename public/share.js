// "Share with a lawyer or friend": selective, zero-server delegation carried
// strictly in the URL #fragment. Personal names stay redacted by default, and
// the order's decryption key is never included in the link.

import { buildShareUrl, encodeShareDetails, MAX_SHARE_URL_CHARS } from './shared/share.js';

const memory = new WeakMap(); // review -> { chosen: Set<number>, includeNames: boolean }

export function renderShare(
  node,
  { review, totalFindings = review?.findings?.length ?? 0, hasHiddenNames, showRedacted, showRestored, language, baseUrl, copyText, t, element },
) {
  if (!review) {
    node.hidden = true;
    node.replaceChildren();
    return;
  }
  if (!memory.has(review)) {
    memory.set(review, {
      chosen: new Set(review.findings.map((_, index) => index)),
      includeNames: false,
    });
  }
  const choice = memory.get(review);

  const urlInput = element('input', {
    id: 'share-url',
    type: 'text',
    className: 'share-url',
    readOnly: true,
    spellcheck: false,
    autocomplete: 'off',
  });
  urlInput.setAttribute('aria-label', t('shareLinkLabel'));
  const copyBtn = element('button', { id: 'share-copy', type: 'button', className: 'primary', textContent: t('shareCopy') });
  const lengthNote = element('p', { id: 'share-length', className: 'note share-length', role: 'status' });
  let copyTimer = null;
  let encodeSeq = 0;

  async function refreshLink() {
    const seq = ++encodeSeq;
    // Clear the previous link and disable copy immediately so an unchecked name
    // or finding can never be copied while compression is still running.
    urlInput.value = '';
    copyBtn.disabled = true;
    if (review.findings.length > 0 && choice.chosen.size === 0) {
      lengthNote.dataset.tone = 'problem';
      lengthNote.textContent = t('shareNone');
      return;
    }
    const formatText = choice.includeNames ? showRestored : showRedacted;
    const { fragment, tooLarge } = await encodeShareDetails({
      review,
      selectedIndexes: [...choice.chosen],
      totalFindings,
      formatText,
      language,
      namesHidden: !choice.includeNames,
    });
    if (seq !== encodeSeq) return;
    if (tooLarge) {
      lengthNote.dataset.tone = 'problem';
      lengthNote.textContent = t('shareTooLarge');
      return;
    }
    const fullUrl = buildShareUrl(baseUrl, fragment);
    urlInput.value = fullUrl;
    copyBtn.disabled = false;
    const len = fullUrl.length;
    if (len > MAX_SHARE_URL_CHARS) {
      lengthNote.dataset.tone = 'problem';
      lengthNote.textContent = t('shareTooLong', { n: len, max: MAX_SHARE_URL_CHARS });
    } else {
      lengthNote.dataset.tone = 'good';
      lengthNote.textContent = t('shareFits', { n: len, max: MAX_SHARE_URL_CHARS });
    }
  }

  const list = element('ul', { className: 'letter-choice share-choice' });
  review.findings.forEach((finding, index) => {
    const box = element('input', { type: 'checkbox', checked: choice.chosen.has(index) });
    const quoteText = element('span', { textContent: (choice.includeNames ? showRestored : showRedacted)(finding.quote) });
    box.addEventListener('change', () => {
      if (box.checked) choice.chosen.add(index);
      else choice.chosen.delete(index);
      refreshLink();
    });
    const level = element('span', { className: 'level', textContent: t(finding.severity) });
    const item = element('li', {}, element('label', {}, box, level, quoteText));
    item.dataset.level = finding.severity;
    list.append(item);
  });

  const controls = [];
  if (hasHiddenNames) {
    const namesBox = element('input', { id: 'share-include-names', type: 'checkbox', checked: choice.includeNames });
    const namesLabel = element('label', { className: 'share-names-toggle' }, namesBox, element('span', { textContent: t('shareIncludeNames') }));
    namesBox.addEventListener('change', () => {
      choice.includeNames = namesBox.checked;
      // Update displayed finding quotes immediately so the user sees what goes into the link.
      const fmt = choice.includeNames ? showRestored : showRedacted;
      [...list.children].forEach((li, index) => {
        const label = li.children?.[0];
        const span = label?.children?.[2];
        if (span && review.findings[index]) span.textContent = fmt(review.findings[index].quote);
      });
      refreshLink();
    });
    controls.push(namesLabel);
  }

  copyBtn.addEventListener('click', async () => {
    if (!urlInput.value) return;
    const ok = await copyText(urlInput.value, urlInput);
    clearTimeout(copyTimer);
    copyBtn.textContent = t(ok ? 'copied' : 'copyManual');
    copyTimer = setTimeout(() => (copyBtn.textContent = t('shareCopy')), ok ? 1_500 : 3_000);
  });

  const children = [
    element('h3', { textContent: t('shareTitle') }),
    element('p', { className: 'note', textContent: t('shareHelp') }),
  ];
  if (review.findings.length > 0) children.push(list);
  children.push(
    ...controls,
    element('div', { className: 'recover-row share-row' }, urlInput, copyBtn),
    lengthNote,
  );
  node.replaceChildren(...children);
  refreshLink();
}

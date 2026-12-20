// "Got a revised contract?" UI panel: compares an old and a new contract text
// entirely in the browser (zero requests, zero storage, textContent only).
// Works both on Step 1 (using #source if present) and on Step 4 (using the
// reviewed contract when still in this tab's memory, or letting the user paste).

import { compareVersions } from './shared/diff.js';

export function mountVersionDiff(
  container,
  { idPrefix, getBaseText, readContractFile, t, reasons, element },
) {
  let oldText = '';
  let newText = '';
  let customOld = false;
  let lastError = null;
  let fileSeq = 0;

  const oldBox = element('textarea', {
    id: `${idPrefix}-old`,
    className: 'sheet diff-input',
    spellcheck: false,
    autocomplete: 'off',
  });
  const newBox = element('textarea', {
    id: `${idPrefix}-new`,
    className: 'sheet diff-input',
    spellcheck: false,
    autocomplete: 'off',
  });
  const fileInput = element('input', {
    id: `${idPrefix}-file`,
    type: 'file',
    accept: '.pdf,.docx,.txt',
    hidden: true,
  });
  const openFileBtn = element('button', {
    id: `${idPrefix}-open-file`,
    type: 'button',
  });
  const clearBtn = element('button', {
    id: `${idPrefix}-clear`,
    type: 'button',
  });
  const oldWrap = element('div', { className: 'diff-old-wrap' });
  const oldLabel = element('label', { className: 'diff-label', htmlFor: oldBox.id });
  const newLabel = element('label', { className: 'diff-label', htmlFor: newBox.id });
  const baseBadge = element('p', { id: `${idPrefix}-base-note`, className: 'note diff-base-note', hidden: true });
  const lead = element('p', { className: 'note diff-lead' });
  const errorBox = element('p', { id: `${idPrefix}-error`, className: 'alert', hidden: true });
  const output = element('div', { id: `${idPrefix}-output`, className: 'diff-output' });
  output.setAttribute('role', 'region');
  output.setAttribute('aria-live', 'polite');

  function effectiveOld() {
    if (customOld) return oldText;
    const base = getBaseText?.() ?? '';
    return base.trim() ? base : oldText;
  }

  function renderTrapGroup(kind, titleKey, items) {
    if (items.length === 0) return null;
    const reasonMap = reasons();
    const list = element(
      'ul',
      { className: 'diff-trap-list' },
      ...items.map(({ id, quote, replacement }) => {
        const parts = [element('strong', { textContent: Object.hasOwn(reasonMap, id) ? reasonMap[id] : id })];
        if (kind === 'gone') {
          parts.push(
            element(
              'p',
              { className: 'diff-trap-side' },
              element('span', { className: 'diff-side-label', textContent: `${t('diffWas')}: ` }),
              quote,
            ),
            element(
              'p',
              { className: 'diff-trap-side diff-trap-now' },
              element('span', { className: 'diff-side-label', textContent: `${t('diffNow')}: ` }),
              replacement ?? t('diffClauseRemoved'),
            ),
          );
        } else {
          parts.push(element('blockquote', { className: 'quick-quote', textContent: quote }));
        }
        return element('li', {}, ...parts);
      }),
    );
    const card = element(
      'div',
      { className: 'diff-trap-group' },
      element('h4', { textContent: t(titleKey, { n: items.length }) }),
      list,
    );
    card.dataset.kind = kind;
    return card;
  }

  function renderResult() {
    const base = effectiveOld().trim();
    const revised = newText.trim();
    errorBox.hidden = !lastError;
    errorBox.textContent = lastError ? t(lastError) : '';

    if (!base || !revised) {
      output.replaceChildren(
        element('p', {
          className: 'note',
          textContent: !base ? t('diffNeedOld') : t('diffNeedNew'),
        }),
      );
      return;
    }

    const res = compareVersions(base, revised);
    const nodes = [];

    // 0. Honest truncation and mixed-alphabet warnings come first, before any summary.
    if (res.truncated) {
      nodes.push(
        element('p', {
          className: 'alert diff-warn',
          textContent: t('diffTruncated', { max: res.comparedChars }),
        }),
      );
    }
    if (res.mixedAlphabet.length > 0) {
      nodes.push(
        element('p', {
          className: 'alert diff-warn',
          textContent: t('diffMixedAlphabet', { words: res.mixedAlphabet.join(', ') }),
        }),
      );
    }

    // 1. Traps delta on top — the single most important signal for the customer.
    const { gone, stayed, appeared } = res.traps;
    const trapCards = [
      renderTrapGroup('appeared', 'diffTrapsAppeared', appeared),
      renderTrapGroup('gone', 'diffTrapsGone', gone),
      renderTrapGroup('stayed', 'diffTrapsStayed', stayed),
    ].filter(Boolean);

    if (trapCards.length > 0) {
      nodes.push(element('div', { className: 'diff-traps' }, ...trapCards));
    } else {
      nodes.push(element('p', { className: 'note diff-traps-none', textContent: t('diffTrapsNone') }));
    }

    // 2. Clause-level changes summary and details.
    const { changed, added, removed } = res.clauses;
    if (res.identical) {
      nodes.push(element('p', { className: 'diff-same', textContent: t('diffIdentical') }));
    } else if (res.truncated && changed.length === 0 && added.length === 0 && removed.length === 0) {
      nodes.push(
        element('p', {
          className: 'note',
          textContent: t('diffIdenticalTruncated', { max: res.comparedChars }),
        }),
      );
    } else {
      nodes.push(
        element('p', {
          className: 'diff-summary',
          textContent: t('diffCounts', {
            changed: changed.length,
            added: added.length,
            removed: removed.length,
          }),
        }),
      );

      if (changed.length > 0) {
        const list = element(
          'ul',
          { className: 'diff-clauses' },
          ...changed.map(({ marker, parts }) => {
            const p = element('p', { className: 'diff-clause-text' });
            if (marker) p.append(element('strong', { textContent: marker }), ' ');
            for (const part of parts) {
              if (part.kind === 'removed') p.append(element('del', { textContent: part.text }));
              else if (part.kind === 'added') p.append(element('ins', { textContent: part.text }));
              else p.append(part.text);
            }
            const li = element('li', { className: 'diff-clause' }, p);
            li.dataset.kind = 'changed';
            return li;
          }),
        );
        nodes.push(element('h4', { textContent: t('diffChangedTitle', { n: changed.length }) }), list);
      }

      if (added.length > 0) {
        const list = element(
          'ul',
          { className: 'diff-clauses' },
          ...added.map((text) => {
            const li = element('li', { className: 'diff-clause' }, element('p', { className: 'diff-clause-text', textContent: text }));
            li.dataset.kind = 'added';
            return li;
          }),
        );
        nodes.push(element('h4', { textContent: t('diffAddedTitle', { n: added.length }) }), list);
      }

      if (removed.length > 0) {
        const list = element(
          'ul',
          { className: 'diff-clauses' },
          ...removed.map((text) => {
            const li = element('li', { className: 'diff-clause' }, element('p', { className: 'diff-clause-text', textContent: text }));
            li.dataset.kind = 'removed';
            return li;
          }),
        );
        nodes.push(element('h4', { textContent: t('diffRemovedTitle', { n: removed.length }) }), list);
      }
    }

    output.replaceChildren(...nodes);
  }

  function syncLabels() {
    const base = getBaseText?.() ?? '';
    const hasAutoBase = !customOld && Boolean(base.trim());
    oldWrap.hidden = hasAutoBase;
    baseBadge.hidden = !hasAutoBase;
    baseBadge.textContent = hasAutoBase ? t('diffUsingCurrent') : '';
    lead.textContent = t('diffHelp');
    oldLabel.textContent = t('diffOldLabel');
    oldBox.placeholder = t('diffOldPlaceholder');
    oldBox.setAttribute('aria-label', t('diffOldLabel'));
    newLabel.textContent = t('diffNewLabel');
    newBox.placeholder = t('diffNewPlaceholder');
    newBox.setAttribute('aria-label', t('diffNewLabel'));
    openFileBtn.textContent = t('diffOpenFile');
    clearBtn.textContent = t('diffClear');
    output.setAttribute('aria-label', t('diffResultLabel'));
    renderResult();
  }

  oldBox.addEventListener('input', () => {
    customOld = true;
    oldText = oldBox.value;
    lastError = null;
    renderResult();
  });

  newBox.addEventListener('input', () => {
    newText = newBox.value;
    lastError = null;
    renderResult();
  });

  openFileBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const [file] = fileInput.files ?? [];
    fileInput.value = '';
    if (!file || !readContractFile) return;
    const seq = ++fileSeq;
    openFileBtn.disabled = true;
    try {
      const text = await readContractFile(file);
      if (seq !== fileSeq) return;
      newBox.value = text;
      newText = text;
      lastError = null;
      renderResult();
    } catch (error) {
      if (seq === fileSeq) {
        lastError = error?.code === 'scan' ? 'errorScan' : 'errorFile';
        renderResult();
      }
    } finally {
      if (seq === fileSeq) openFileBtn.disabled = false;
    }
  });

  clearBtn.addEventListener('click', () => {
    fileSeq += 1;
    openFileBtn.disabled = false;
    oldText = '';
    newText = '';
    customOld = false;
    lastError = null;
    oldBox.value = '';
    newBox.value = '';
    syncLabels();
  });

  oldWrap.replaceChildren(oldLabel, oldBox);
  container.replaceChildren(
    lead,
    baseBadge,
    oldWrap,
    newLabel,
    newBox,
    element('div', { className: 'actions diff-actions' }, openFileBtn, clearBtn, fileInput),
    errorBox,
    output,
  );
  syncLabels();

  return {
    refresh() {
      syncLabels();
    },
    reset() {
      fileSeq += 1;
      openFileBtn.disabled = false;
      oldText = '';
      newText = '';
      customOld = false;
      lastError = null;
      oldBox.value = '';
      newBox.value = '';
      syncLabels();
    },
  };
}

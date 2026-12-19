// "See what was sent": the request that left this browser, next to what stayed.
// It shows the request itself, kept since the moment it was sent, and never
// puts it together a second time for display.

import { countKinds, ends, tryToOpen } from './shared/evidence.js';

export function renderEvidence(node, { order, t, kindLabel, element }) {
  node.hidden = !order?.sent;
  if (node.hidden) return node.replaceChildren();
  const { sent, key, entries } = order;
  const code = (text) => element('code', { textContent: text });
  const row = (label, ...value) => [element('dt', { textContent: t(label) }), element('dd', {}, ...value)];

  const dots = '•'.repeat(24);
  const secret = code(dots);
  const reveal = element('button', { type: 'button', textContent: t('sentReveal') });
  reveal.addEventListener('click', () => {
    const hidden = secret.textContent === dots;
    secret.textContent = hidden ? key : dots;
    reveal.textContent = t(hidden ? 'sentConceal' : 'sentReveal');
  });

  const check = element('button', { type: 'button', textContent: t('sentCheck') });
  const result = element('ul', { hidden: true });
  result.setAttribute('role', 'status');
  check.addEventListener('click', async () => {
    const { wrong, firstLine } = await tryToOpen(sent, key);
    result.replaceChildren(
      element('li', { textContent: t(wrong === null ? 'sentWrongKey' : 'sentBroken') }),
      element('li', { textContent: firstLine === null ? t('sentBroken') : t('sentRightKey', { line: firstLine }) }),
    );
    result.hidden = false;
  });

  const kinds = countKinds(entries).map(([kind, n]) => `${kindLabel(kind)}: ${n}`).join(', ');
  return node.replaceChildren(
    element('summary', { textContent: t('sentTitle') }),
    element('div', { className: 'evidence' },
      element('section', {},
        element('h3', { textContent: t('sentLeft') }),
        element('dl', {},
          ...row('sentId', code(sent.id)),
          ...row('sentLanguage', code(sent.language)),
          ...row('sentErase', code(sent.eraseHash)),
          ...row('sentDocument', code(ends(sent.document)), element('p', { textContent: t('sentSize', { n: sent.document.length }) })),
        ),
      ),
      element('section', {},
        element('h3', { textContent: t('sentStayed') }),
        element('dl', {},
          ...row('sentKey', secret, reveal),
          ...row('sentHidden', kinds || t('sentNothing')),
        ),
      ),
    ),
    element('p', { textContent: t('sentHelp') }),
    check,
    result,
  );
}

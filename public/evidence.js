// "See what was sent": the request that left this browser, next to what stayed.
// It shows the request itself, kept since the moment it was sent, and never
// puts it together a second time for display.

import { countKinds, ends, tryMemoAlone, tryTampered, tryToOpen } from './shared/evidence.js';

export function renderEvidence(node, { order, t, kindLabel, element }) {
  const sent = order?.sent;
  const validSent = Boolean(
    sent && typeof sent.id === 'string' && typeof sent.document === 'string'
      && typeof sent.eraseHash === 'string' && typeof sent.language === 'string',
  );
  node.hidden = !validSent;
  if (node.hidden) return node.replaceChildren();
  const { key } = order;
  // What really left the browser: with the outer layer when the server offered a key.
  const wire = order.wire?.wrapped ? order.wire : null;
  const entries = Array.isArray(order.entries) ? order.entries : [];
  const code = (text) => element('code', { textContent: text });
  const row = (label, ...value) => [element('dt', { textContent: t(label) }), element('dd', {}, ...value)];

  const dots = '•'.repeat(24);
  const secret = code(dots);
  const reveal = element('button', { type: 'button', textContent: t('sentReveal') });
  reveal.setAttribute('aria-expanded', 'false');
  reveal.addEventListener('click', () => {
    const hidden = secret.textContent === dots;
    secret.textContent = hidden ? key : dots;
    reveal.textContent = t(hidden ? 'sentConceal' : 'sentReveal');
    reveal.setAttribute('aria-expanded', String(hidden));
  });

  const check = element('button', { type: 'button', textContent: t('sentCheck') });
  const result = element('ul', { className: 'evidence-result', hidden: true });
  result.setAttribute('role', 'status');
  check.addEventListener('click', async () => {
    const [{ wrong, firstLine }, tampered, memoAlone] = await Promise.all([
      tryToOpen(sent, key), tryTampered(sent, key), tryMemoAlone(wire, key),
    ]);
    const line = (ok, text) => {
      const item = element('li', { textContent: text });
      item.dataset.tone = ok ? 'good' : 'problem';
      return item;
    };
    result.replaceChildren(
      line(wrong === null, t(wrong === null ? 'sentWrongKey' : 'sentBroken')),
      line(tampered === null, t(tampered === null ? 'sentTampered' : 'sentBroken')),
      line(firstLine !== null, firstLine === null ? t('sentBroken') : t(wire ? 'sentRightKeyInner' : 'sentRightKey', { line: firstLine })),
      ...(wire ? [line(memoAlone === null, t(memoAlone === null ? 'sentMemoAlone' : 'sentBroken'))] : []),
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
          ...(sent.backup ? row('sentBackup', code('true')) : []),
          ...row('sentErase', code(sent.eraseHash)),
          ...(wire
            ? [
                ...row('sentServerKey', code(wire.wrapped.keyId)),
                ...row('sentOneTimeKey', code(ends(wire.wrapped.clientKey))),
                ...row('sentDocumentWrapped', code(ends(wire.wrapped.sealed)), element('p', { textContent: t('sentSize', { n: wire.wrapped.sealed.length }) })),
              ]
            : row('sentDocument', code(ends(sent.document)), element('p', { textContent: t('sentSize', { n: sent.document.length }) }))),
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
    element('p', { textContent: t(wire ? 'sentHelpWrapped' : 'sentHelp') }),
    check,
    result,
  );
}

// "Write to the other side": a polite letter made from the findings the
// customer ticks. It is put together right here from the finished review. No
// request is sent, and the AI is not asked again.

const LANGUAGES = { ru: 'Рус', kk: 'Қаз', en: 'Eng' };
// Not in i18n.js: the letter follows the contract, not the page.
const PARTS = {
  ru: {
    open: 'Здравствуйте!\n\nСпасибо за договор. Прошу изменить в нём следующие пункты:',
    now: (quote) => `Сейчас написано: «${quote}»`,
    ask: 'Предлагаю',
    close: 'Если вы с чем-то не согласны, давайте обсудим. Пожалуйста, ответьте, когда вам будет удобно.\n\nС уважением,',
  },
  kk: {
    open: 'Сәлеметсіз бе!\n\nШартты жібергеніңізге рахмет. Шарттың мына тармақтарын өзгертуді сұраймын:',
    now: (quote) => `Қазір былай жазылған: «${quote}»`,
    ask: 'Ұсынысым',
    close: 'Келіспейтін тұстарыңыз болса, бірге талқылайық. Өзіңізге ыңғайлы уақытта жауап беруіңізді сұраймын.\n\nҚұрметпен,',
  },
  en: {
    open: 'Hello,\n\nThank you for the contract. I would like to ask for these changes:',
    now: (quote) => `It now says: “${quote}”`,
    ask: 'I suggest',
    close: 'If you see any of this differently, let us talk it over. Please reply when it suits you.\n\nBest regards,',
  },
};

export function languageOf(text) {
  if (/[әғқңөұүһі]/iu.test(text)) return 'kk';
  const cyrillic = text.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  return latin > cyrillic ? 'en' : 'ru';
}

// `findings` are the chosen ones, with the hidden data already put back.
export function buildLetter(findings, language) {
  if (findings.length === 0) return '';
  const { open, now, ask, close } = PARTS[language];
  // The quote gets marks of its own, so the ones it came with go away.
  const bare = (quote) => quote.trim().replace(/^[«“"]+|[»”"]+$/gu, '');
  const items = findings.map(
    ({ quote, suggestion }, i) => `${i + 1}. ${now(bare(quote))}\n   ${ask}: ${suggestion.trim()}`,
  );
  return [open, ...items, close].join('\n\n');
}

const memory = new WeakMap(); // findings -> what the customer chose for them

// `show` puts the hidden data back, `t` translates, `element` makes a node.
export function renderLetter(node, { findings, show, t, element }) {
  node.hidden = findings.length === 0;
  if (node.hidden) return node.replaceChildren();
  if (!memory.has(findings)) {
    memory.set(findings, {
      chosen: new Set(findings.filter(({ severity }) => severity === 'high')),
      language: languageOf(findings.map(({ quote }) => quote).join(' ')),
    });
  }
  const choice = memory.get(findings);

  const text = element('textarea', { className: 'letter-text', spellcheck: false });
  text.setAttribute('aria-label', t('letterTitle'));
  const note = element('p', { className: 'note' });
  const copy = element('button', { type: 'button', className: 'primary', textContent: t('letterCopy') });
  const save = element('button', { type: 'button', textContent: t('letterSave') });

  const update = () => {
    const shown = findings
      .filter((finding) => choice.chosen.has(finding))
      .map(({ quote, suggestion }) => ({ quote: show(quote), suggestion: show(suggestion) }));
    text.value = buildLetter(shown, choice.language);
    copy.disabled = save.disabled = shown.length === 0;
    const notes = [];
    if (shown.length === 0) notes.push(t('letterNone'));
    if (shown.some(({ suggestion }) => languageOf(suggestion) !== choice.language)) notes.push(t('letterMixed'));
    if (/\[\p{L}[\p{L} ]* \d+\]/u.test(text.value)) notes.push(t('letterPlaceholders'));
    note.textContent = notes.join(' ');
    note.hidden = notes.length === 0;
  };

  const list = element('ul', { className: 'letter-choice' });
  for (const finding of findings) {
    const box = element('input', { type: 'checkbox', checked: choice.chosen.has(finding) });
    box.addEventListener('change', () => {
      if (box.checked) choice.chosen.add(finding);
      else choice.chosen.delete(finding);
      update();
    });
    const level = element('span', { className: 'level', textContent: t(finding.severity) });
    level.dataset.level = finding.severity;
    list.append(element('li', {}, element('label', {}, box, level, element('span', { textContent: show(finding.quote) }))));
  }

  const languages = element('div', { className: 'languages' });
  languages.setAttribute('role', 'group');
  languages.setAttribute('aria-label', t('letterLanguage'));
  for (const [code, label] of Object.entries(LANGUAGES)) {
    const button = element('button', { type: 'button', textContent: label, lang: code });
    const mark = () => button.setAttribute('aria-pressed', String(choice.language === code));
    button.addEventListener('click', () => {
      choice.language = code;
      for (const other of languages.children) other.setAttribute('aria-pressed', String(other === button));
      update();
    });
    mark();
    languages.append(button);
  }

  let resetTimer = null;
  copy.addEventListener('click', async () => {
    let ok = false;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text.value);
      ok = true;
    } catch {
      text.focus?.();
      text.select?.();
    }
    clearTimeout(resetTimer);
    copy.textContent = t(ok ? 'copied' : 'copyManual');
    resetTimer = setTimeout(() => (copy.textContent = t('letterCopy')), ok ? 1_500 : 3_000);
  });
  save.addEventListener('click', () => {
    // The byte order mark lets the simplest Windows editors read Cyrillic.
    const url = URL.createObjectURL(new Blob(['\uFEFF', text.value.replaceAll('\n', '\r\n')], { type: 'text/plain' }));
    element('a', { href: url, download: 'sybyr-letter.txt' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  });

  update();
  return node.replaceChildren(
    element('h3', { textContent: t('letterTitle') }),
    element('p', { textContent: t('letterHelp') }),
    list,
    element('div', { className: 'letter-language' }, element('span', { textContent: t('letterLanguage') }), languages),
    text,
    note,
    element('div', { className: 'actions' }, copy, save),
  );
}

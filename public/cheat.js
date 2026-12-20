// "Try to cheat us": one button, and the visitor's own browser attacks a trial order on
// this server. See src/shared/cheat.js for what it does.

import { tryToCheat } from './shared/cheat.js';

async function request(method, path, { body } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

export function mountCheat({ $, t, element, getLanguage, getInfo, loadContract }) {
  let results = [];
  let state = 'idle'; // idle, running, done, failed

  function render() {
    $('cheat-start').disabled = state === 'running';
    $('cheat-start').textContent = t(state === 'running' ? 'cheatRunning' : state === 'idle' ? 'cheatStart' : 'cheatAgain');
    $('cheat-list').hidden = results.length === 0;
    $('cheat-list').replaceChildren(
      ...results.map(({ id, held, by, detail }) => {
        const row = element(
          'li',
          {},
          element('strong', { textContent: t(`cheat_${id}`) }),
          element('span', { className: 'cheat-verdict', textContent: t(held ? (id === 'erased' ? 'cheatErased' : 'cheatHeld') : 'cheatBroke') }),
          element('small', { textContent: `${t(by === 'server' ? 'cheatByServer' : 'cheatByBrowser')}${detail.startsWith('HTTP') ? ` · ${detail}` : ''}` }),
        );
        row.dataset.held = String(held);
        return row;
      }),
    );
    const broken = results.filter(({ held }) => !held).length;
    const attempts = results.filter(({ id }) => id !== 'erased').length;
    $('cheat-summary').hidden = state === 'idle' || state === 'running';
    $('cheat-summary').dataset.tone = state === 'failed' || broken > 0 ? 'problem' : 'good';
    $('cheat-summary').textContent =
      state === 'failed' ? t('cheatUnavailable') : broken > 0 ? t('cheatProblem', { n: broken }) : t('cheatSummary', { n: attempts });
  }

  $('cheat-start').addEventListener('click', async () => {
    if (state === 'running') return;
    results = [];
    state = 'running';
    render();
    try {
      await tryToCheat({
        request,
        contract: await loadContract(),
        language: getLanguage(),
        demoPayment: Boolean(getInfo()?.demoPayment),
        onResult: (result) => {
          results.push(result);
          render();
        },
      });
      state = 'done';
    } catch {
      state = 'failed';
    }
    render();
  });
  render();
  return { refresh: render };
}

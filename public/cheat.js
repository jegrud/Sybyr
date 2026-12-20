// "Try to cheat us": one button, and the visitor's own browser attacks a trial order on
// this server. See src/shared/cheat.js for what it does.

import { exchange, placeTrial, tryToCheat } from './shared/cheat.js';

async function request(method, path, { body } = {}) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

const KINDS = { sent: 'cheatProofSent', answer: 'cheatProofAnswer', tried: 'cheatProofTried', control: 'cheatProofControl' };

export function mountCheat({ $, t, element, getLanguage, getInfo, loadContract }) {
  let results = [];
  let state = 'idle'; // idle, running, done, failed
  const unfolded = new Set(); // Which rows show their request, kept when the list is drawn again.

  const proofLines = (proof) =>
    proof.flatMap(({ kind, text }) => [
      element('span', { className: 'cheat-kind', textContent: t(KINDS[kind]) }),
      element('code', { textContent: text }),
    ]);

  function proofOf({ id, proof }) {
    const box = element('details', { className: 'cheat-proof', open: unfolded.has(id) },
      element('summary', { textContent: t('cheatProofShow') }), ...proofLines(proof));
    box.addEventListener('toggle', () => (box.open ? unfolded.add(id) : unfolded.delete(id)));
    return box;
  }

  function render() {
    $('cheat-start').disabled = state === 'running';
    $('cheat-start').textContent = t(state === 'running' ? 'cheatRunning' : state === 'idle' ? 'cheatStart' : 'cheatAgain');
    $('cheat-list').hidden = results.length === 0;
    $('cheat-list').replaceChildren(
      ...results.map(({ id, held, by, detail, proof }) => {
        const row = element(
          'li',
          {},
          element('strong', { textContent: t(`cheat_${id}`) }),
          element('span', { className: 'cheat-verdict', textContent: t(held ? (id === 'erased' ? 'cheatErased' : 'cheatHeld') : 'cheatBroke') }),
          element('small', { textContent: `${t(by === 'server' ? 'cheatByServer' : 'cheatByBrowser')}${detail.startsWith('HTTP') ? ` · ${detail}` : ''}` }),
          proofOf({ id, proof }),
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

  // ---- The visitor attacks by hand: an order of their own, and every answer word for word ----

  let trial = null;
  let log = []; // { proof, note }

  function renderOwn() {
    $('cheat-own-start').textContent = t(trial ? 'cheatOwnAgain' : 'cheatOwnStart');
    $('cheat-own').hidden = !trial;
    $('cheat-guess').placeholder = t('cheatOwnGuess');
    $('cheat-guess').setAttribute('aria-label', t('cheatOwnGuess'));
    $('cheat-own-lead').textContent = trial ? t('cheatOwnLead', { id: trial.id }) : '';
    for (const id of ['cheat-own-read', 'cheat-own-delete', 'cheat-own-real']) $(id).disabled = Boolean(trial?.gone);
    $('cheat-own-log').hidden = log.length === 0;
    $('cheat-own-log').replaceChildren(...log.map(({ proof, note }) =>
      element('li', {}, element('strong', { textContent: t(note) }), ...proofLines(proof))));
  }

  async function attackByHand(method, body, judge) {
    if (!trial || trial.gone) return;
    const mine = trial;
    const reply = await request(method, mine.path, { body }).catch(() => null);
    if (trial !== mine) return;
    log = [
      reply ? { proof: exchange(method, mine.path, body, reply), note: judge(reply) } : { proof: [], note: 'cheatUnavailable' },
      ...log,
    ].slice(0, 6);
    renderOwn();
  }

  $('cheat-own-start').addEventListener('click', async () => {
    $('cheat-own-start').disabled = true;
    const last = trial;
    try {
      // The order before it is of no use to anybody: it goes first.
      if (last && !last.gone) await request('DELETE', last.path, { body: { password: last.password } }).catch(() => {});
      trial = await placeTrial({ request, contract: await loadContract(), language: getLanguage() });
      log = [];
    } catch {
      trial = last;
      log = [{ proof: [], note: 'cheatUnavailable' }];
      $('cheat-own').hidden = false;
    } finally {
      $('cheat-own-start').disabled = false;
    }
    renderOwn();
  });
  $('cheat-own-read').addEventListener('click', () =>
    attackByHand('GET', undefined, (reply) => (reply.body.answer ? 'cheatBroke' : 'cheatOwnNoAnswer')));
  $('cheat-own-delete').addEventListener('click', () =>
    attackByHand('DELETE', { password: $('cheat-guess').value.trim() }, (reply) => {
      if (reply.status === 200 && trial) trial.gone = true;
      return reply.status === 200 ? 'cheatBroke' : 'cheatOwnWrong';
    }));
  // The other half of the proof: the same request with the right password works.
  $('cheat-own-real').addEventListener('click', () =>
    attackByHand('DELETE', { password: trial?.password }, (reply) => {
      if (reply.status === 200 && trial) trial.gone = true;
      return reply.status === 200 ? 'cheatOwnDeleted' : 'cheatUnavailable';
    }));

  const refresh = () => {
    render();
    renderOwn();
  };
  refresh();
  return { refresh };
}

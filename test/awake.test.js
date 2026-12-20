import assert from 'node:assert/strict';
import { test } from 'node:test';

import { keepAwake } from '../src/server/awake.js';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition) {
  for (let i = 0; i < 400 && !condition(); i += 1) await pause(5);
  assert.ok(condition(), 'it never happened');
}

test('the site visits its own public address until the given date and then lets the host sleep', async (t) => {
  const visits = [];
  let time = Date.parse('2026-12-20T00:00:00Z');
  const stop = keepAwake({
    url: 'https://example.test',
    until: '2026-12-31',
    everyMs: 5,
    now: () => time,
    fetch: async (url) => {
      visits.push(String(url));
      return new Response('');
    },
  });
  t.after(stop);
  await until(() => visits.length >= 2);
  assert.equal(visits[0], 'https://example.test/icon.svg');

  time = Date.parse('2026-12-31T00:00:00Z');
  await pause(30);
  const total = visits.length;
  await pause(40);
  assert.equal(visits.length, total);
});

test('a failed visit is reported once and the visits go on', async (t) => {
  const lines = [];
  let visits = 0;
  const stop = keepAwake({
    url: 'https://example.test',
    until: '2999-01-01',
    everyMs: 5,
    log: (line) => lines.push(line),
    fetch: async () => {
      visits += 1;
      throw new TypeError('fetch failed');
    },
  });
  t.after(stop);
  await until(() => visits >= 3);
  assert.deepEqual(lines, ['Could not visit our own page: fetch failed']);
});

test('an error page of the host counts as a failed visit', async (t) => {
  const lines = [];
  const stop = keepAwake({
    url: 'https://example.test',
    until: '2999-01-01',
    everyMs: 5,
    log: (line) => lines.push(line),
    fetch: async () => new Response('Bad Gateway', { status: 502 }),
  });
  t.after(stop);
  await until(() => lines.length > 0);
  assert.deepEqual(lines, ['Could not visit our own page: HTTP 502']);
});

test('a mistake in the settings is noticed at the start', () => {
  assert.throws(() => keepAwake({ url: 'https://example.test', until: 'soon' }), /not a date/);
  assert.throws(() => keepAwake({ url: 'sybyr', until: '2999-01-01' }), { code: 'ERR_INVALID_URL' });
});

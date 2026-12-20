import assert from 'node:assert/strict';
import { test } from 'node:test';

import { exam, FAIR, TRAPS } from '../eval/quick-check-exam.js';

test('the quick check stays as good as in the exam its author had not seen', () => {
  assert.deepEqual([Object.values(TRAPS).flat().length, FAIR.length], [48, 40]);
  const { kinds, alarms } = exam();
  const found = kinds.reduce((sum, kind) => sum + kind.found, 0);
  assert.ok(found >= 40, `${found} of 48`);
  assert.ok(alarms.length <= 1, alarms.join('\n'));
});

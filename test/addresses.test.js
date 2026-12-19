import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AddressBook } from '../src/server/addresses.js';

const address = (letter) => `utest1${letter.repeat(60)}`;

function walletWith(...answers) {
  return {
    asked: 0,
    async newAddress() {
      this.asked += 1;
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
}

test('prepared addresses are given out once each, without asking the wallet', async () => {
  const wallet = walletWith('first', 'second');
  const prepared = [address('q'), address('q'), ` ${address('z')}`, '', 'nonsense', `u1${'q'.repeat(60)}`];
  const book = new AddressBook({ wallet, network: 'test', prepared });
  assert.deepEqual([await book.newAddress(), await book.newAddress()], [address('q'), address('z')]);
  assert.equal(wallet.asked, 0);
  assert.equal(await book.newAddress(), 'second', 'then the wallet takes over');
});

test('the first address of the wallet is never given out, also not after a failure', async () => {
  const book = new AddressBook({ wallet: walletWith(new Error('busy'), 'first', 'second', 'third'), network: 'test' });
  await assert.rejects(book.newAddress(), /busy/);
  assert.deepEqual([await book.newAddress(), await book.newAddress()], ['second', 'third']);
});

// Checks the payments named in the README and in docs/ without our server, our wallet or any key.
//
//   npm run verify:chain
//
// It asks a public light wallet server, which is not ours, for every transaction and
// reads the raw bytes itself: is it in a block, and does it have a single transparent
// input or output? None means that the chain shows no address and no amount.
// What it cannot show is what the payments were for: only the viewing key of the
// receiving wallet can read a memo, and publishing that key would hand out the keys of
// all past orders.

import { readdirSync, readFileSync } from 'node:fs';
import { connect } from 'node:http2';
import { pathToFileURL } from 'node:url';

// No second public testnet server could be confirmed to answer on December 20, 2026,
// so none is guessed here. LIGHTWALLETD adds one of your own choice, tried first:
//   LIGHTWALLETD=https://host:port npm run verify:chain
export const DEFAULT_SERVERS = ['https://testnet.zec.rocks:443'];
const METHOD = '/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetTransaction';
const TIMEOUT_MS = 15_000;
const TRIES = 3;
const PAUSE_MS = 2_000;

// The server answered, and the answer was no: asking again changes nothing.
export class Answer extends Error {}

// ---- The few lines of protobuf and transaction format that are needed ----

function readVarint(bytes, at) {
  let value = 0n;
  for (let shift = 0n; ; shift += 7n) {
    const byte = bytes[at];
    if (byte === undefined || shift > 63n) throw new Error('Unreadable answer');
    at += 1;
    value |= BigInt(byte & 0x7f) << shift;
    if (byte < 0x80) return [value, at];
  }
}

// RawTransaction { bytes data = 1; uint64 height = 2; }
export function readRawTransaction(message) {
  const out = { data: null, height: 0 };
  for (let at = 0; at < message.length; ) {
    const [tag, next] = readVarint(message, at);
    const [value, after] = readVarint(message, next);
    if (tag === 10n) {
      out.data = message.subarray(after, after + Number(value));
      if (out.data.length !== Number(value)) throw new Error('Unreadable answer');
      at = after + Number(value);
    } else if (tag === 16n) {
      out.height = Number(value);
      at = after;
    } else throw new Error('Unreadable answer');
  }
  return out;
}

// The header of a transaction, up to the number of transparent inputs and outputs.
// A fully shielded one has none of either, so the two counts are two zero bytes.
export function readTransparentParts(data) {
  const header = data.readUInt32LE(0);
  const version = header & 0x7fffffff;
  if (header >>> 31 !== 1 || version < 5) throw new Error(`Transaction version ${version} is not read here`);
  // Version group, consensus branch, lock time and expiry height, 4 bytes each.
  const inputs = data[20];
  if (inputs !== 0) return { version, shielded: false };
  return { version, shielded: data[21] === 0 };
}

// ---- gRPC over the HTTP/2 that Node.js already has ----

export function askServer(server, txid) {
  // The network writes transaction ids backwards.
  const hash = Buffer.from(txid, 'hex').reverse();
  const message = Buffer.concat([Buffer.from([0x1a, hash.length]), hash]);
  const frame = Buffer.concat([Buffer.from([0, 0, 0, 0, message.length]), message]);
  return new Promise((resolve, reject) => {
    const session = connect(server);
    const fail = (error) => {
      session.destroy();
      reject(error);
    };
    session.setTimeout(TIMEOUT_MS, () => fail(new Error('No answer in time')));
    session.on('error', fail);
    const request = session.request({ ':method': 'POST', ':path': METHOD, 'content-type': 'application/grpc', te: 'trailers' });
    const chunks = [];
    let status = null;
    const note = (headers) => { status = headers['grpc-status'] ?? status; };
    request.on('response', note);
    request.on('trailers', note);
    request.on('error', fail);
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      session.close();
      const body = Buffer.concat(chunks);
      if (status !== '0' || body.length < 5) return reject(new Answer(`The server does not know it (status ${status})`));
      return resolve(readRawTransaction(body.subarray(5)));
    });
    request.end(frame);
  });
}

export function serversFrom(env = process.env) {
  const own = env.LIGHTWALLETD?.trim();
  return own ? [own, ...DEFAULT_SERVERS.filter((server) => server !== own)] : [...DEFAULT_SERVERS];
}

// Every server gets a few tries, because a light server or the network on the way
// fails now and then. A clear answer from a server is not retried.
export async function check(txid, { servers = serversFrom(), ask = askServer, tries = TRIES, pause = PAUSE_MS } = {}) {
  const failures = [];
  for (const server of servers) {
    const host = new URL(server).host;
    for (let attempt = 1; attempt <= tries; attempt += 1) {
      let answer;
      try {
        answer = await ask(server, txid);
      } catch (error) {
        if (error instanceof Answer) {
          failures.push(`${host} answered: ${error.message}`);
          break;
        }
        if (attempt === tries) failures.push(`${host} could not be reached in ${tries} tries (${error.message})`);
        else await new Promise((resolve) => setTimeout(resolve, pause));
        continue;
      }
      try {
        const { version, shielded } = readTransparentParts(answer.data);
        return { server: new URL(server).hostname, height: answer.height, version, shielded, bytes: answer.data.length };
      } catch (error) {
        failures.push(`${host} answered: ${error.message}`);
        break;
      }
    }
  }
  return { problem: failures.join('; '), unreachable: failures.every((failure) => failure.includes('could not be reached')) };
}

// The README keeps the short version and links to docs/ for the tables, so the
// payments are looked for in both.
export function namedTransactions(root = new URL('../', import.meta.url)) {
  const docs = new URL('docs/', root);
  const files = [new URL('README.md', root)];
  for (const name of readdirSync(docs).sort()) if (name.endsWith('.md')) files.push(new URL(name, docs));
  const text = files.map((file) => readFileSync(file, 'utf8')).join('\n');
  return [...new Set([...text.matchAll(/transactions\/([0-9a-f]{64})/g)].map((match) => match[1]))];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const txids = namedTransactions();
  console.log(`${txids.length} transactions are named in the README and in docs/. Asking a public server about them.\n`);
  const results = await Promise.all(txids.map((txid) => check(txid)));
  let bad = 0;
  results.forEach(({ problem, server, height, version, shielded, bytes }, i) => {
    const fine = !problem && height > 0 && shielded;
    if (!fine) bad += 1;
    const said = problem ?? `block ${height}, version ${version}, ${bytes} bytes, ${shielded ? 'no transparent input or output' : 'PARTLY TRANSPARENT'}, says ${server}`;
    console.log(`  ${fine ? 'ok  ' : 'FAIL'}  ${txids[i].slice(0, 16)}…  ${said}`);
  });
  const unreachable = results.filter((result) => result.unreachable).length;
  if (bad === 0) console.log('\nAll of them are on the chain, and none shows an address or an amount.');
  else if (unreachable === bad) {
    console.log(`\n${bad} could not be checked, because no server could be reached. That says nothing about the payments.`);
    console.log('Try again later, from another network, or name another testnet light server: LIGHTWALLETD=https://host:port npm run verify:chain');
  } else console.log(`\n${bad} could not be confirmed.`);
  process.exitCode = bad === 0 ? 0 : 1;
}

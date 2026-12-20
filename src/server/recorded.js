// What the AI said about our own example contracts on December 19, 2026.
//
// When no model can be reached, a paid order for one of these examples gets that
// answer instead of none, so that a visitor can still walk the whole path: payment,
// key in the memo, encrypted answer, letter. The answer carries the day it was
// written, and the page says so next to it. It never answers for anybody's own
// contract: the document has to be our example to the last character.

import { redact } from '../shared/redact.js';

export const RECORDED_ON = '2026-12-19';

// `examples`: [original text, the review the AI gave], as kept in samples/.
export function createRecordedReviews(examples) {
  const reviews = new Map(
    examples.map(([text, { costCents, ...review }]) => [redact(text.trim()).text, { ...review, recorded: RECORDED_ON }]),
  );
  return (document) => reviews.get(document) ?? null;
}

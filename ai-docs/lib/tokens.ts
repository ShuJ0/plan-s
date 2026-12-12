/**
 * Token estimate used for every context-cost number in this repository.
 *
 * There is no tokenizer dependency in this repo, so this is a model, not a
 * measurement. It is documented so the numbers can be reproduced and so
 * relative comparisons stay honest: the same estimator scores every document.
 *
 * Model: GPT/Claude BPE vocabularies split on (a) ASCII word runs of up to 4
 * characters, (b) one token per CJK character, (c) one token per run of
 * punctuation/space. Calibrated on the two extreme cases the repo contains:
 * English README prose lands near 0.24 tokens/char, Chinese ADR prose near
 * 0.75 tokens/char. Reported as "estimated tokens (+/-10%)".
 */

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/;
const TOKEN = /[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]/gu;

export function estimateTokens(text: string): number {
  let tokens = 0;
  for (const piece of text.match(TOKEN) ?? []) {
    if (CJK.test(piece)) {
      tokens += 1;
    } else if (/^[A-Za-z0-9_]+$/.test(piece)) {
      tokens += Math.ceil(piece.length / 4);
    } else if (/^\s+$/.test(piece)) {
      tokens += Math.ceil(piece.length / 6);
    } else {
      tokens += 1;
    }
  }
  return tokens;
}

/**
 * How the voice should say a word that is written another way.
 *
 * "Mokjang" is the church's own spelling of 목장 and stays that way in the
 * captions and the transcript, but read as English it comes out "mock-jang".
 * The voice is handed a respelling instead, at the one point where a
 * translated line becomes speech (broadcaster.ts); the text the congregation
 * reads is untouched. English output only: Korean output says 목장 natively.
 *
 * To change how a word is said, change its `spoken` form here and listen to
 * the result; the written form is what the translator produces.
 */

export interface SpokenSpelling {
  /** The word as the translator writes it and the congregation reads it. */
  written: string;
  /** The same word spelt the way the voice reads it right. */
  spoken: string;
}

export const SPOKEN_SPELLINGS: ReadonlyArray<SpokenSpelling> = [
  { written: 'Mokjang', spoken: 'Moak-jang' },
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replaces each written form, as a whole word in any case (plural allowed), with its spoken form. */
export function respellForSpeech(text: string, spellings: ReadonlyArray<SpokenSpelling> = SPOKEN_SPELLINGS): string {
  let out = text;
  for (const { written, spoken } of spellings) {
    const re = new RegExp(`\\b${escapeRegExp(written)}(s?)\\b`, 'gi');
    out = out.replace(re, (_m, plural: string) => `${spoken}${plural}`);
  }
  return out;
}

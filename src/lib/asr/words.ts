export interface AsrWord {
  text: string;
  start?: number;
  end?: number;
  /** Attached to the previous word without a space (CJK characters, line breaks). */
  join?: boolean;
}

const CJK = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** Joins recognized words into text: a space between words unless joined or both sides are CJK. */
export function wordsToText(words: AsrWord[]): string {
  let out = '';
  for (const w of words) {
    if (!w.text) continue;
    const last = out[out.length - 1];
    const needSpace =
      out.length > 0 &&
      !w.join &&
      !/\s/.test(last) &&
      !(CJK.test(last) && CJK.test(w.text[0]));
    out += (needSpace ? ' ' : '') + w.text;
  }
  return out;
}

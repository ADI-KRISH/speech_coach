// Counted facts. Pure functions: no browser APIs, so they are easy to test.

export const LONG_PAUSE_SEC = 1.5;

const FILLERS = [
  ["um", /\bu+m+\b/g],
  ["uh", /\bu+h+\b/g],
  ["er", /\be+r+m*\b/g],
  ["hmm", /\bh+m+\b/g],
  ["you know", /\byou know\b/g],
  ["I mean", /\bi mean\b/g],
  ["basically", /\bbasically\b/g],
  ["actually", /\bactually\b/g],
  ["literally", /\bliterally\b/g],
  ["sort of / kind of", /\b(sort|kind) of\b/g],
  [", like,", /,\s*like\s*,/g],
];

export function words(text) {
  return (text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}']+/gu) || []);
}

export function countFillers(text) {
  const lower = text.toLowerCase();
  const found = {};
  for (const [name, pattern] of FILLERS) {
    const n = (lower.match(pattern) || []).length;
    if (n) found[name] = n;
  }
  return found;
}

export function countRepeats(list) {
  let n = 0;
  for (let i = 1; i < list.length; i++) if (list[i] === list[i - 1]) n++;
  return n;
}

// Share of different words, averaged over 50-word windows so long talks are not punished.
export function vocabularyVariety(list, size = 50) {
  if (!list.length) return 0;
  if (list.length <= size) return new Set(list).size / list.length;
  let sum = 0;
  for (let i = 0; i + size <= list.length; i++) sum += new Set(list.slice(i, i + size)).size / size;
  return sum / (list.length - size + 1);
}

export function computeMetrics(turns) {
  const all = [];
  const fillers = {};
  let repeats = 0, speakingSec = 0, longPauses = 0, longestPause = 0;
  for (const t of turns) {
    const w = words(t.text);
    all.push(...w);
    repeats += countRepeats(w);
    for (const [k, v] of Object.entries(countFillers(t.text))) fillers[k] = (fillers[k] || 0) + v;
    speakingSec += t.speakingSec;
    for (const p of t.pauses) {
      if (p >= LONG_PAUSE_SEC) longPauses++;
      longestPause = Math.max(longestPause, p);
    }
  }
  const minutes = speakingSec / 60;
  const fillerTotal = Object.values(fillers).reduce((a, b) => a + b, 0);
  return {
    wordCount: all.length,
    speakingSec: Math.round(speakingSec),
    wpm: minutes > 0 ? Math.round(all.length / minutes) : 0,
    fillers,
    fillerTotal,
    fillersPer100: all.length ? +(fillerTotal * 100 / all.length).toFixed(1) : 0,
    repeats,
    repeatsPer100: all.length ? +(repeats * 100 / all.length).toFixed(1) : 0,
    longPauses,
    longPausesPerMin: minutes > 0 ? +(longPauses / minutes).toFixed(1) : 0,
    longestPause: +longestPause.toFixed(1),
    variety: Math.round(vocabularyVariety(all) * 100),
  };
}

// The app's own fixed rule (not an official IELTS formula). Returns the score and every deduction.
export function fluencyScore(m) {
  const deductions = [];
  const take = (points, why) => {
    const p = Math.min(3, Math.round(points * 2) / 2); // no single problem costs more than 3
    if (p > 0) deductions.push({ points: p, why });
  };
  if (m.wpm < 120) take((120 - m.wpm) / 10 * 0.5, `Slow pace: ${m.wpm} words per minute (aim for 120-160)`);
  if (m.wpm > 160) take((m.wpm - 160) / 10 * 0.5, `Fast pace: ${m.wpm} words per minute (aim for 120-160)`);
  take((m.fillersPer100 - 1) * 0.5, `Fillers: ${m.fillersPer100} per 100 words (limit 1)`);
  take((m.longPausesPerMin - 1) * 0.5, `Long pauses: ${m.longPausesPerMin} per minute (limit 1)`);
  take((m.repeatsPer100 - 1) * 0.5, `Repeated words: ${m.repeatsPer100} per 100 words (limit 1)`);
  const score = 9 - deductions.reduce((a, d) => a + d.points, 0);
  return { score: Math.max(1, score), deductions };
}

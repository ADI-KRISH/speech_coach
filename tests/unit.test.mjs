import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { computeMetrics, countFillers, fluencyScore } from "../js/metrics.js";
import { parseAiReport, overallScore, buildReport } from "../js/report.js";
import { pickChatModel, pickSttModel } from "../js/api.js";
import { VERSION } from "../js/version.js";

const turn = (text, speakingSec = 30, pauses = []) => ({ text, speakingSec, pauses });
const good = (extra = {}) => JSON.stringify({
  scores: { grammar: 6.9, vocabulary: "6", coherence: 5.5, relevance: 7 },
  mistakes: [{ quote: "he go to school", problem: "verb", better: "he goes to school" },
    { quote: "I never said this", problem: "x", better: "y" }],
  weaknesses: [{ title: "Verbs", drill: "Practise" }], verdict: "Weak verbs.", ...extra,
});

test("counts fillers without matching inside words", () => {
  assert.deepEqual(countFillers("Umm, the umbrella is, uh, you know, huge"), { um: 1, uh: 1, "you know": 1 });
});

test("metrics: pace, long pauses, repeats", () => {
  const m = computeMetrics([turn("the the cat sat", 2, [0.5, 1.6, 3])]);
  assert.equal(m.wpm, 120);
  assert.equal(m.longPauses, 2);
  assert.equal(m.repeats, 1);
  assert.equal(m.longestPause, 3);
});

test("empty input gives zeros, not errors", () => {
  assert.equal(computeMetrics([]).wpm, 0);
});

test("fluency: clean speech scores 9; slow speech with fillers loses marks", () => {
  assert.equal(fluencyScore({ wpm: 140, fillersPer100: 0, longPausesPerMin: 0, repeatsPer100: 0 }).score, 9);
  const bad = fluencyScore({ wpm: 80, fillersPer100: 7, longPausesPerMin: 3, repeatsPer100: 1 });
  assert.equal(bad.score, 3);
  assert.equal(bad.deductions.length, 3);
  const worst = fluencyScore({ wpm: 0, fillersPer100: 50, longPausesPerMin: 20, repeatsPer100: 20 });
  assert.equal(worst.score, 1);
  assert.ok(worst.deductions.every((d) => d.points <= 3));
});

test("AI report: rounds down and drops quotes the speaker never said", () => {
  const r = parseAiReport("<think>{no}</think>```json\n" + good() + "\n```", [turn("Yesterday he go to school.")]);
  assert.equal(r.scores.grammar, 6.5);
  assert.equal(r.scores.vocabulary, 6);
  assert.equal(r.mistakes.length, 1);
  assert.equal(overallScore({ a: 6, b: 7, c: 7 }), 6.5);
});

test("AI report: missing or impossible scores are rejected", () => {
  for (const scores of [{}, { grammar: 12, vocabulary: 5, coherence: 5, relevance: 5 },
    { grammar: null, vocabulary: 5, coherence: 5, relevance: 5 }]) {
    assert.throws(() => parseAiReport(good({ scores }), [turn("hi")]));
  }
});

test("short speech is not scored and the AI is not called", async () => {
  const r = await buildReport("t", [turn("too short")], () => assert.fail("should not be called"));
  assert.equal(r.tooShort, true);
});

test("report retries once after a badly formed answer", async () => {
  let calls = 0;
  const text = "he go to school " + "word ".repeat(80);
  const r = await buildReport("t", [turn(text)], async () => (++calls === 1 ? "sorry" : good()));
  assert.equal(calls, 2);
  assert.ok(r.overall > 0 && r.lowConfidence);
});

test("model picking for FreeLLMAPI and Groq", () => {
  assert.equal(pickChatModel(["auto", "x"]), "auto");
  assert.equal(pickSttModel(["auto", "x"]), "auto");
  assert.equal(pickSttModel(["whisper-large-v3-turbo", "whisper-large-v3"]), "whisper-large-v3");
  assert.equal(pickChatModel(["whisper-large-v3", "llama-guard-70b", "llama-3.3-70b"]), "llama-3.3-70b");
});

test("versions match and every app file is saved for offline use", () => {
  const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  assert.ok(sw.includes(`const VERSION = "${VERSION}"`));
  for (const f of readdirSync(new URL("../js", import.meta.url))) assert.ok(sw.includes(`./js/${f}`), f);
});

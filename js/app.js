import { VERSION } from "./version.js";
import * as store from "./storage.js";
import * as api from "./api.js";
import { openMic } from "./audio.js";
import { buildReport, MIN_WORDS } from "./report.js";

const MODES = {
  conversation: { name: "Conversation", about: "The AI keeps asking follow-up questions.",
    system: "You are a speaking-practice partner. Ask one short follow-up question at a time that makes the speaker explain more." },
  solo: { name: "Solo talk", about: "Speak non-stop, then get your report." },
  challenge: { name: "Challenge", about: "The AI disagrees. Defend your view.",
    system: "You are a tough but polite debate opponent. Disagree with the speaker's latest point with one short counter-argument, then ask them to answer it." },
};
const TOPICS = [
  "Should AI be used in schools?", "A project you are proud of", "Is remote work better than office work?",
  "A problem in your city and how to fix it", "Why should a company hire you?",
  "Do social media apps do more harm than good?", "A skill everyone should learn", "A time you failed and what you learned",
];
const LABELS = { fluency: "Fluency", grammar: "Grammar", vocabulary: "Vocabulary", coherence: "Logic and flow", relevance: "Staying on topic" };

const view = document.getElementById("view");
let settings = store.loadSettings();
let live = null; // the running practice session

// All text is added as text nodes, never as HTML, so AI replies cannot inject code.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const show = (...nodes) => { view.replaceChildren(...nodes.flat().filter(Boolean)); window.scrollTo(0, 0); };
const button = (text, onclick, cls = "") => h("button", { type: "button", className: cls, onclick }, text);
const ready = () => settings.chatModel && settings.sttModel;

// ---------- Home ----------
function home(preset = {}) {
  endLive();
  let mode = preset.mode || "conversation";
  const topic = h("input", { id: "topic", value: preset.topic || "", placeholder: "Type any topic" });
  const cards = Object.entries(MODES).map(([key, m]) => {
    const card = button("", () => {
      mode = key;
      cards.forEach((c) => c.setAttribute("aria-pressed", String(c === card)));
    }, "card");
    card.setAttribute("aria-pressed", String(key === mode));
    card.append(h("strong", {}, m.name), h("span", {}, m.about));
    return card;
  });
  const warn = h("p", { className: "error", role: "alert" });
  show(
    !ready() && h("div", { className: "notice" }, "First, add your free AI key. ", button("Open Settings", settingsPage, "link")),
    h("h2", {}, "1. Pick a mode"), h("div", { className: "cards" }, cards),
    h("h2", {}, "2. Pick a topic"), topic,
    h("div", { className: "chips" },
      button("Surprise me", () => (topic.value = TOPICS[Math.floor(Math.random() * TOPICS.length)]), "chip"),
      TOPICS.slice(0, 4).map((t) => button(t, () => (topic.value = t), "chip"))),
    warn,
    button("Start speaking", () => {
      if (!ready()) return (warn.textContent = "Add your key in Settings and press Test connection first.");
      if (!topic.value.trim()) return (warn.textContent = "Type or pick a topic.");
      practise(mode, topic.value.trim());
    }, "primary"),
  );
}

// ---------- Practice ----------
function endLive() {
  if (!live) return;
  const s = live;
  live = null;
  s.turn?.stop();
  s.mic?.close();
  window.speechSynthesis?.cancel();
  s.wake?.release().catch(() => {});
  clearInterval(s.clock);
}

function say(text) {
  if (!settings.speakReplies || !window.speechSynthesis) return Promise.resolve();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-IN";
    const timer = setTimeout(resolve, 4000 + text.split(/\s+/).length * 600);
    u.onend = u.onerror = () => { clearTimeout(timer); resolve(); };
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  });
}

async function practise(mode, topic) {
  endLive();
  const s = (live = { id: Date.now(), mode, topic, turns: [], prompt: "", seconds: 0 });
  const status = h("p", { className: "status", role: "status" }, "Opening the microphone…");
  const prompt = h("p", { className: "prompt" });
  const meter = h("meter", { min: 0, max: 1, value: 0, "aria-label": "Microphone level" });
  const clock = h("p", { className: "clock" }, "0:00");
  const log = h("ol", { className: "log" });
  const errorBox = h("div", { className: "error", role: "alert" });
  const doneBtn = button("Done speaking", () => s.turn?.stop(), "primary");
  const endBtn = button("End and get report", () => {
    s.ending = true;
    window.speechSynthesis?.cancel();
    if (s.turn) s.turn.stop();
    else if (!s.busy) finish();
    status.textContent = "Finishing…";
  });
  doneBtn.disabled = true;
  show(h("h2", {}, `${MODES[mode].name}: ${topic}`), prompt, status, meter, clock,
    h("div", { className: "row" }, mode !== "solo" && doneBtn, endBtn,
      button("Cancel", () => confirm("Discard this session?") && home({ mode, topic }), "link")),
    errorBox, h("h3", {}, "What the app heard"), log);

  const alive = () => live === s;

  // Runs a network step; on failure the user can retry without losing speech.
  async function attempt(label, fn) {
    s.busy = true;
    while (alive()) {
      status.textContent = label;
      try {
        const result = await fn();
        s.busy = false;
        return result;
      } catch (e) {
        if (!alive()) break;
        status.textContent = "Something went wrong.";
        const choice = await new Promise((resolve) => errorBox.replaceChildren(
          h("p", {}, e.message),
          button("Try again", () => resolve(true)),
          button(s.turns.length ? "Skip and get report" : "Back to home", () => resolve(false), "link")));
        errorBox.replaceChildren();
        if (!choice) { s.ending = true; break; }
      }
    }
    s.busy = false;
    return null;
  }

  async function nextPrompt() {
    const history = s.turns.slice(-8).flatMap((t) => [
      ...(t.prompt ? [{ role: "assistant", content: t.prompt }] : []), { role: "user", content: t.text }]);
    const reply = await attempt("Thinking…", () => api.chat(settings, [
      { role: "system", content: `${MODES[mode].system} Topic: "${topic}". Reply in easy English, at most 2 sentences. No praise, no corrections, no lists.` },
      ...(history.length ? history : [{ role: "user", content: "Start the practice with your first question." }]),
    ]));
    if (!alive() || s.ending || !reply) return;
    s.prompt = reply;
    prompt.textContent = reply;
    status.textContent = "Listen…";
    await say(reply);
  }

  async function finish() {
    if (!alive() || s.finished) return;
    s.finished = true;
    const session = { id: s.id, mode, topic, turns: s.turns };
    endLive();
    if (!session.turns.length) return home({ mode, topic });
    store.saveSession(session); // saved first, so speech is never lost
    await makeReport(session);
  }

  try {
    s.mic = await openMic();
    if (!alive()) return s.mic.close();
  } catch (e) {
    status.textContent = e.message;
    return;
  }
  navigator.wakeLock?.request("screen").then((w) => (alive() ? (s.wake = w) : w.release())).catch(() => {});

  if (mode !== "solo") await nextPrompt();
  while (alive() && !s.ending) {
    status.textContent = mode === "solo"
      ? "Listening. Speak, then press End and get report."
      : `Your turn. Speak now. A ${settings.turnSilence}-second silence ends your turn.`;
    doneBtn.disabled = false;
    s.turn = s.mic.record({
      autoStopAfter: mode === "solo" ? 0 : settings.turnSilence,
      onLevel: (level, secs) => {
        meter.value = level;
        const total = Math.floor(s.seconds + secs);
        clock.textContent = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
      },
    });
    const take = await s.turn.done;
    if (!alive()) return;
    s.turn = null;
    doneBtn.disabled = true;
    meter.value = 0;
    if (!take.heard) {
      if (!s.ending) {
        status.textContent = "I could not hear speech. Move closer to the microphone.";
        await new Promise((r) => setTimeout(r, 2000));
      }
      continue;
    }
    s.seconds += take.speakingSec;
    const text = await attempt("Writing down what you said…", () => api.transcribe(settings, take.blob));
    if (!alive()) return;
    if (text) {
      s.turns.push({ prompt: s.prompt, text, speakingSec: take.speakingSec, pauses: take.pauses });
      log.append(h("li", {}, text));
    }
    if (mode === "solo") break;
    if (!s.ending) await nextPrompt();
  }
  await finish();
}

// ---------- Report ----------
async function makeReport(session) {
  const wait = h("p", { className: "status", role: "status" }, "The examiner is marking your speech…");
  show(h("h2", {}, "Report"), wait);
  try {
    const grader = { ...settings, chatModel: settings.gradeModel || settings.chatModel };
    session.report = await buildReport(session.topic, session.turns, (m) => api.chat(grader, m, 0));
    session.report.model = grader.chatModel;
    store.saveSession(session);
    if (wait.isConnected) reportPage(session);
  } catch (e) {
    if (wait.isConnected) show(
      h("h2", {}, "Report not ready"), h("p", { className: "error" }, e.message),
      h("p", {}, "Your speech is saved in History."),
      button("Try again", () => makeReport(session), "primary"), button("Home", () => home(), "link"));
  }
}

function reportPage(session) {
  endLive();
  const r = session.report;
  const m = r.metrics;
  const earlier = store.loadHistory().filter((s) => s.id < session.id && s.report?.scores).slice(0, 5);
  const average = (get) => earlier.reduce((a, s) => a + get(s.report), 0) / earlier.length;
  const change = (now, get) => {
    if (!earlier.length) return "–";
    const d = now - average(get);
    return `${d > 0 ? "+" : ""}${d.toFixed(1)}`;
  };
  const table = (rows) => h("table", {}, rows.map((row, i) => h("tr", {}, row.map((c) => h(i ? "td" : "th", {}, String(c))))));
  const fillerList = Object.entries(m.fillers).map(([k, v]) => `${k} × ${v}`).join(", ") || "none found";

  const facts = [
    h("h3", {}, "Counted facts"),
    table([["Measure", "Yours"], ["Words", m.wordCount], ["Speaking time", `${m.speakingSec} s`],
      ["Words per minute", m.wpm], ["Fillers (at least)", `${m.fillerTotal} (${fillerList})`],
      ["Long pauses", `${m.longPauses} (longest ${m.longestPause} s)`], ["Repeated words", m.repeats],
      ["Different words", `${m.variety}%`]]),
  ];
  const scored = r.tooShort ? [
    h("div", { className: "notice" }, `Too short to score. You said ${m.wordCount} words; at least ${MIN_WORDS} are needed.`),
  ] : [
    h("p", { className: "overall" }, `${r.overall} / 9`),
    h("p", {}, "Practice estimate, not an official IELTS result. Pronunciation is not scored."),
    h("p", { className: "small" }, `Marked by model: ${r.model}`),
    r.lowConfidence && h("div", { className: "notice" }, "Short sample: speak longer for a more reliable score."),
    h("p", { className: "verdict" }, r.verdict),
    table([["Area", "Score", `Change vs last ${earlier.length || 5}`], ...Object.entries(r.scores).map(([k, v]) =>
      [LABELS[k], v, change(v, (x) => x.scores[k])]), ["Overall", r.overall, change(r.overall, (x) => x.overall)]]),
    h("h3", {}, "Why you lost marks"),
    h("ul", {}, r.deductions.map((d) => h("li", {}, `Fluency −${d.points}: ${d.why}`)),
      Object.entries(r.reasons).filter(([, v]) => v).map(([k, v]) => h("li", {}, `${LABELS[k]}: ${v}`))),
    h("h3", {}, "Your sentences, fixed"),
    r.mistakes.length ? h("ul", {}, r.mistakes.map((x) => h("li", {},
      h("q", {}, x.quote), h("p", {}, x.problem), h("p", { className: "better" }, `Better: ${x.better}`))))
      : h("p", {}, "No quoted mistakes could be verified for this session."),
    h("h3", {}, "Work on these next"),
    h("ol", {}, r.weaknesses.map((w) => h("li", {}, h("strong", {}, w.title), h("p", {}, w.drill)))),
  ];
  show(h("h2", {}, session.topic), scored, facts,
    h("details", {}, h("summary", {}, "Full transcript"),
      session.turns.map((t) => h("div", {}, t.prompt && h("p", { className: "prompt small" }, t.prompt), h("p", {}, t.text)))),
    h("div", { className: "row" },
      button("Retry this topic", () => practise(session.mode, session.topic), "primary"), button("Home", () => home())));
}

// ---------- History ----------
function historyPage() {
  endLive();
  const list = store.loadHistory();
  const note = h("p", { role: "status" });
  const file = h("input", { type: "file", accept: "application/json", onchange: async () => {
    try {
      const n = store.importHistory(JSON.parse(await file.files[0].text()));
      historyPage();
      view.append(h("p", { role: "status" }, `Imported ${n} sessions.`));
    } catch (e) { note.textContent = e.message; }
  } });
  show(h("h2", {}, "History"),
    list.length ? h("ul", { className: "history" }, list.map((s) => h("li", {},
      button(`${new Date(s.id).toLocaleString()} · ${s.topic} · ${s.report?.overall ?? "not scored"}`,
        () => (s.report ? reportPage(s) : makeReport(s)), "card"),
      button("Delete", () => { if (confirm("Delete this session?")) { store.deleteSession(s.id); historyPage(); } }, "link"))))
      : h("p", {}, "No sessions yet."),
    h("h3", {}, "Move history between laptop and phone"),
    button("Download backup", () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(list)], { type: "application/json" }));
      h("a", { href: url, download: "speech-coach-history.json" }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }),
    h("label", {}, "Import a backup", file), note);
}

// ---------- Settings ----------
function settingsPage() {
  endLive();
  const draft = { ...settings };
  const note = h("p", { role: "status" });
  const inputs = {};
  const field = (key, label, extra = {}) => {
    inputs[key] = h("input", { value: draft[key], autocomplete: "off", ...extra,
      oninput: (e) => (draft[key] = e.target.value) });
    return h("label", {}, label, inputs[key]);
  };
  const save = () => { settings = { ...draft, turnSilence: Math.min(10, Math.max(2, Number(draft.turnSilence) || 3)) }; store.saveSettings(settings); };

  const test = button("Test connection", async () => {
    note.textContent = "Testing…";
    try {
      if (!draft.sttKey && draft.sttUrl === draft.chatUrl) { draft.sttKey = draft.chatKey; inputs.sttKey.value = draft.sttKey; }
      for (const [kind, pick] of [["chat", api.pickChatModel], ["stt", api.pickSttModel]]) {
        const ids = await api.listModels(draft[`${kind}Url`], draft[`${kind}Key`]);
        document.getElementById(`${kind}-models`).replaceChildren(...ids.map((id) => h("option", { value: id })));
        if (!ids.includes(draft[`${kind}Model`])) {
          draft[`${kind}Model`] = pick(ids);
          inputs[`${kind}Model`].value = draft[`${kind}Model`];
        }
      }
      if (!draft.chatModel || !draft.sttModel) throw new Error("Connected, but pick the model names yourself.");
      save();
      note.textContent = "Connected and saved. You are ready to practise.";
    } catch (e) { note.textContent = e.message; }
  }, "primary");

  show(h("h2", {}, "Settings"),
    h("p", {}, "Easiest: create a free key at console.groq.com/keys, paste it below, and press Test connection."),
    h("details", {}, h("summary", {}, "Using FreeLLMAPI?"),
      h("p", {}, "1. In FreeLLMAPI's .env file add this line, then restart it:"),
      h("code", {}, `DASHBOARD_ORIGINS=${location.origin}`),
      h("p", {}, "2. Below, set both service addresses to your FreeLLMAPI address ending in /v1 (on the same laptop: http://localhost:3001/v1)."),
      h("p", {}, "3. Paste your freellmapi- key and press Test connection. If the browser asks to access your local network, allow it.")),
    h("h3", {}, "AI that talks and marks"),
    field("chatKey", "API key", { type: "password" }), field("chatUrl", "Service address"),
    field("chatModel", "Model", { list: "chat-models" }), h("datalist", { id: "chat-models" }),
    field("gradeModel", "Marking model (optional, one fixed model keeps scores comparable)", { list: "chat-models" }),
    h("h3", {}, "Speech-to-text (Whisper)"),
    h("p", {}, "Leave the key empty to reuse the one above (same address only)."),
    field("sttKey", "API key", { type: "password" }), field("sttUrl", "Service address"),
    field("sttModel", "Model", { list: "stt-models" }), h("datalist", { id: "stt-models" }),
    h("h3", {}, "Practice"),
    field("turnSilence", "Seconds of silence that end your turn (2-10)", { type: "number", min: 2, max: 10 }),
    h("label", { className: "check" }, h("input", { type: "checkbox", checked: draft.speakReplies,
      onchange: (e) => (draft.speakReplies = e.target.checked) }), "Read AI replies aloud"),
    h("div", { className: "row" }, test, button("Save", () => { save(); note.textContent = "Saved."; })),
    note,
    h("p", { className: "small" }, `Keys stay on this device. Your audio and text are sent to the services above. Version ${VERSION}`));
}

// ---------- Install updates ----------
function watchUpdates() {
  if (!("serviceWorker" in navigator)) return;
  const banner = document.getElementById("update");
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register("./sw.js").then((reg) => {
    const offer = () => {
      if (!reg.waiting || !navigator.serviceWorker.controller) return;
      banner.hidden = false;
      banner.querySelector("button").onclick = () => {
        if (live && !confirm("Updating ends this session. Continue?")) return;
        reg.waiting?.postMessage("update");
      };
    };
    offer();
    reg.addEventListener("updatefound", () => reg.installing.addEventListener("statechange", offer));
    document.addEventListener("visibilitychange", () => !document.hidden && reg.update().catch(() => {}));
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (hadController && !reloading) { reloading = true; location.reload(); }
  });
}

document.getElementById("nav-home").onclick = () => leave(() => home());
document.getElementById("nav-history").onclick = () => leave(historyPage);
document.getElementById("nav-settings").onclick = () => leave(settingsPage);
function leave(go) {
  if (live && !confirm("Leave and discard this session?")) return;
  go();
}

watchUpdates();
home();

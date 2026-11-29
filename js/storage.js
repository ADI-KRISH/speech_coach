// Everything is stored on this device only.
const SETTINGS = "coach.settings";
const HISTORY = "coach.history";
const GROQ = "https://api.groq.com/openai/v1";

export const DEFAULT_SETTINGS = {
  chatUrl: GROQ, chatKey: "", chatModel: "", gradeModel: "",
  sttUrl: GROQ, sttKey: "", sttModel: "",
  turnSilence: 3, speakReplies: true,
};

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

export const loadSettings = () => ({ ...DEFAULT_SETTINGS, ...read(SETTINGS, {}) });
export const saveSettings = (s) => localStorage.setItem(SETTINGS, JSON.stringify(s));
export const loadHistory = () => read(HISTORY, []);

export function saveSession(session) {
  const list = loadHistory().filter((s) => s.id !== session.id);
  list.push(session);
  list.sort((a, b) => b.id - a.id);
  localStorage.setItem(HISTORY, JSON.stringify(list.slice(0, 200)));
}

export function deleteSession(id) {
  localStorage.setItem(HISTORY, JSON.stringify(loadHistory().filter((s) => s.id !== id)));
}

export function importHistory(data) {
  if (!Array.isArray(data)) throw new Error("This is not a history backup file.");
  const good = data.filter((s) =>
    s && typeof s.id === "number" && typeof s.topic === "string" && Array.isArray(s.turns));
  good.forEach(saveSession);
  return good.length;
}

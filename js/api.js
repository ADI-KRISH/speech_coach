// Talks to any "OpenAI-compatible" service (Groq, FreeLLMAPI, and others).

const join = (base, path) => base.trim().replace(/\/+$/, "") + path;
const auth = (key) => (key ? { Authorization: `Bearer ${key.trim()}` } : {});

async function request(url, options, timeoutMs = 90000) {
  let res;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new Error(e.name === "TimeoutError"
      ? "The AI service took too long to answer."
      : "Could not reach the AI service. Check your internet and the address in Settings.");
  }
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200);
    const hint = res.status === 401 ? "The API key was rejected."
      : res.status === 429 ? "Free limit reached. Wait a little and try again."
      : res.status === 404 ? "Address or model name not found."
      : "The AI service returned an error.";
    throw new Error(`${hint} (${res.status}) ${body}`);
  }
  return res.json();
}

export async function listModels(base, key) {
  const data = await request(join(base, "/models"), { headers: auth(key) }, 20000);
  return (data.data || []).map((m) => m.id).sort();
}

export function pickChatModel(ids) {
  if (ids.includes("auto")) return "auto";
  const usable = ids.filter((id) => !/whisper|tts|speech|guard|embed|rerank|image|vision|audio|moderat|safeguard/i.test(id));
  for (const p of [/gpt-oss-120b/i, /llama.*70b/i, /70b|120b/i, /qwen|llama|gemini|mistral/i]) {
    const hit = usable.find((id) => p.test(id));
    if (hit) return hit;
  }
  return usable[0] || "";
}

export function pickSttModel(ids) {
  // FreeLLMAPI lists "auto" and routes it to a Whisper-style model itself.
  if (ids.includes("auto")) return "auto";
  const w = ids.filter((id) => /whisper/i.test(id));
  return w.find((id) => /large-v3$/i.test(id)) || w.find((id) => /large/i.test(id)) || w[0] || "";
}

export async function chat(settings, messages, temperature = 0.7) {
  const data = await request(join(settings.chatUrl, "/chat/completions"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth(settings.chatKey) },
    body: JSON.stringify({ model: settings.chatModel, messages, temperature }),
  });
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error("The AI service sent an empty answer.");
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export async function transcribe(settings, blob) {
  const ext = blob.type.includes("mp4") ? "mp4" : blob.type.includes("ogg") ? "ogg" : "webm";
  const form = new FormData();
  form.append("file", blob, `speech.${ext}`);
  form.append("model", settings.sttModel);
  form.append("language", "en");
  form.append("temperature", "0");
  // Nudges Whisper to keep "um" and "uh" instead of tidying them away. Not guaranteed.
  form.append("prompt", "Umm, so, uh, I think, er, you know, it's like, hmm, that's it.");
  const data = await request(join(settings.sttUrl, "/audio/transcriptions"),
    { method: "POST", headers: auth(settings.sttKey), body: form }, 180000);
  return (data.text || "").trim();
}

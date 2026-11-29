// Microphone: records one turn at a time and measures pauses from the sound itself.
export const MAX_TURN_SEC = 600;
const FRAME_MS = 50;

export async function openMic() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw new Error("This browser cannot record audio. Use a recent Chrome or Edge.");
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    throw new Error("Microphone blocked or not found. Allow microphone access and try again.");
  }
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);

  function record({ autoStopAfter = 0, onLevel = () => {} } = {}) {
    ctx.resume();
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
    const chunks = [], pauses = [], recent = [];
    let first = null, last = null, loud = 0, timer, settle;
    const done = new Promise((resolve) => (settle = resolve));
    const started = performance.now();

    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () => settle({
      blob: new Blob(chunks, { type: recorder.mimeType }),
      heard: first !== null,
      speakingSec: first === null ? 0 : Math.max(0.5, last - first),
      pauses,
    });
    const stop = () => {
      clearInterval(timer);
      if (recorder.state !== "inactive") recorder.stop();
      return done;
    };

    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((a, v) => a + v * v, 0) / samples.length);
      recent.push(rms);
      if (recent.length > 200) recent.shift();
      // Background noise = the quietest tenth of the last 10 seconds.
      const floor = [...recent].sort((a, b) => a - b)[Math.floor(recent.length * 0.1)];
      const threshold = Math.min(0.06, Math.max(0.012, floor * 2.5));
      const now = (performance.now() - started) / 1000;
      loud = rms > threshold ? loud + 1 : 0;
      if (loud >= 3) {
        const onset = now - 0.1;
        if (first === null) first = onset;
        else if (onset - last > 0.4) pauses.push(+(onset - last).toFixed(2));
        last = now;
      }
      onLevel(Math.min(1, rms * 8), now);
      if (now >= MAX_TURN_SEC || (autoStopAfter && last !== null && now - last >= autoStopAfter)) stop();
    }, FRAME_MS);

    recorder.start(1000);
    return { stop, done };
  }

  return {
    record,
    close() {
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
    },
  };
}

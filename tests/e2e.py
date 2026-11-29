"""Runs the whole app in a real Chrome with a fake microphone and a fake AI service.
Usage: pip install playwright && playwright install chromium && python3 tests/e2e.py"""
import json, math, random, shutil, struct, subprocess, sys, tempfile, threading, time, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent.parent
work = Path(tempfile.mkdtemp())
site = work / "site"
shutil.copytree(ROOT, site, ignore=shutil.ignore_patterns(".git", "tests"))
shots = ROOT / "tests" / "shots"; shots.mkdir(exist_ok=True)

# Fake voice: 4 s sound, 2 s pause, 4 s sound, 8 s silence.
with wave.open(str(work / "voice.wav"), "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
    for secs, on in [(4, 1), (2, 0), (4, 1), (8, 0)]:
        for i in range(16000 * secs):
            wobble = 0.5 + 0.5 * math.sin(2 * math.pi * 4 * i / 16000)
            w.writeframes(struct.pack("<h", int(on * wobble * random.uniform(-12000, 12000))))

SPEECH = ("Um, I think school is very important because he go to school every day and learn many things. " * 5).strip()
calls = {"stt": 0, "chat": 0, "bytes": [], "fail_next_stt": True}

class Fake(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, code, body=None):
        self.send_response(code)
        for k, v in [("Access-Control-Allow-Origin", "*"), ("Access-Control-Allow-Headers", "*"), ("Content-Type", "application/json")]:
            self.send_header(k, v)
        self.end_headers()
        if body is not None: self.wfile.write(json.dumps(body).encode())
    def do_OPTIONS(self): self.reply(204)
    def do_GET(self): self.reply(200, {"data": [{"id": "auto"}, {"id": "test-model"}]})
    def do_POST(self):
        data = self.rfile.read(int(self.headers["Content-Length"]))
        if self.path.endswith("transcriptions"):
            if calls["fail_next_stt"]:
                calls["fail_next_stt"] = False
                return self.reply(429, {"error": "limit"})
            calls["stt"] += 1; calls["bytes"].append(len(data))
            return self.reply(200, {"text": SPEECH})
        calls["chat"] += 1
        system = json.loads(data)["messages"][0]["content"]
        if "examiner" in system:
            content = json.dumps({"scores": {"grammar": 4, "vocabulary": 4.5, "coherence": 4, "relevance": 6},
                "reasons": {"grammar": "Verb forms are wrong."},
                "mistakes": [{"quote": "he go to school", "problem": "Wrong verb form.", "better": "he goes to school"}],
                "weaknesses": [{"title": f"Weakness {i}", "drill": "Say five sentences."} for i in (1, 2, 3)],
                "verdict": "Repetitive, with basic grammar errors. <img src=x onerror=alert(1)>"})
        else:
            content = "Why do you think that is true?"
        self.reply(200, {"choices": [{"message": {"content": content}}]})

class Quiet(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".webmanifest": "application/manifest+json"}
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache"); super().end_headers()

servers = [ThreadingHTTPServer(("127.0.0.1", 8765), Fake),
           ThreadingHTTPServer(("127.0.0.1", 8766), partial(Quiet, directory=str(site)))]
for s in servers: threading.Thread(target=s.serve_forever, daemon=True).start()
APP = "http://localhost:8766/"

with sync_playwright() as p:
    browser = p.chromium.launch(args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
        f"--use-file-for-fake-audio-capture={work / 'voice.wav'}", "--autoplay-policy=no-user-gesture-required"])
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, permissions=["microphone"], accept_downloads=True)
    page = ctx.new_page()
    errors, dialogs = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and "429" not in m.text and errors.append(m.text))
    page.on("dialog", lambda d: (dialogs.append(d.message), d.accept()))
    page.goto(APP)
    expect(page.get_by_text("First, add your free AI key.")).to_be_visible()
    page.screenshot(path=str(shots / "1-home.png"), full_page=True)

    page.click("#nav-settings")
    page.get_by_label("API key").first.fill("test-key")
    for box in page.get_by_label("Service address").all(): box.fill("http://127.0.0.1:8765/v1")
    page.get_by_label("Read AI replies aloud").uncheck()
    page.get_by_role("button", name="Test connection").click()
    expect(page.get_by_text("Connected and saved.")).to_be_visible()

    # Conversation: first transcription fails, retry keeps the speech.
    page.click("#nav-home")
    page.locator("#topic").fill("School")
    page.get_by_role("button", name="Start speaking").click()
    expect(page.get_by_text("Why do you think that is true?")).to_be_visible()
    expect(page.get_by_text("Free limit reached")).to_be_visible(timeout=30000)
    page.get_by_role("button", name="Try again").click()
    expect(page.locator(".log li")).to_have_count(1, timeout=10000)
    page.screenshot(path=str(shots / "2-practice.png"), full_page=True)
    expect(page.locator(".log li")).to_have_count(2, timeout=45000)  # second turn ends by itself
    page.get_by_role("button", name="End and get report").click()
    expect(page.locator(".overall")).to_be_visible(timeout=15000)
    expect(page.get_by_text("he goes to school")).to_be_visible()
    assert page.locator("main img").count() == 0, "AI text became HTML"
    page.screenshot(path=str(shots / "3-report.png"), full_page=True)
    saved = page.evaluate("JSON.parse(localStorage['coach.history'])")
    print("calls", calls["stt"], calls["chat"], calls["bytes"])
    print("turns", [(t["speakingSec"], t["pauses"]) for t in saved[0]["turns"]])
    print("scores", saved[0]["report"]["scores"], saved[0]["report"]["overall"])
    assert any(1.5 <= x <= 2.6 for t in saved[0]["turns"] for x in t["pauses"]), "2 s pause not measured"

    # Solo mode and comparison with the earlier session.
    page.get_by_role("button", name="Home").click()
    page.get_by_role("button", name="Solo talk").click()
    page.locator("#topic").fill("Solo topic")
    page.get_by_role("button", name="Start speaking").click()
    page.wait_for_timeout(7000)
    page.get_by_role("button", name="End and get report").click()
    expect(page.locator(".overall")).to_be_visible(timeout=15000)
    expect(page.get_by_role("cell", name="0.0").first).to_be_visible()

    page.click("#nav-history")
    expect(page.locator(".history li")).to_have_count(2)
    with page.expect_download() as d: page.get_by_role("button", name="Download backup").click()
    backup = json.loads(Path(d.value.path()).read_text()); assert len(backup) == 2

    # Desktop layout
    page.set_viewport_size({"width": 1280, "height": 800}); page.click("#nav-home")
    page.screenshot(path=str(shots / "4-desktop.png"))

    # Install checks, offline, and the update button.
    cdp = ctx.new_cdp_session(page)
    page.evaluate("navigator.serviceWorker.ready")
    print("manifest errors", cdp.send("Page.getAppManifest")["errors"])
    page.reload(); expect(page.get_by_role("button", name="Start speaking")).to_be_visible()
    ctx.set_offline(True); page.reload()
    expect(page.get_by_role("button", name="Start speaking")).to_be_visible(); ctx.set_offline(False)
    current = (site / "js/version.js").read_text().split('VERSION = "')[1].split('"')[0]
    for name in ("sw.js", "js/version.js"):
        f = site / name; f.write_text(f.read_text().replace(f'"{current}"', '"99.0.0"'))
    page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
    expect(page.get_by_text("A new version is ready.")).to_be_visible(timeout=15000)
    page.get_by_role("button", name="Update now").click()
    page.wait_for_timeout(2500); page.click("#nav-settings")
    expect(page.get_by_text("Version 99.0.0")).to_be_visible()
    expect(page.locator("#update")).to_be_hidden()
    assert page.evaluate("JSON.parse(localStorage['coach.history']).length") == 2
    assert not errors, errors
    browser.close()
for s in servers: s.shutdown()
print("ALL BROWSER CHECKS PASSED")

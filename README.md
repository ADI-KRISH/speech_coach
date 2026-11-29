# Speech Coach

Practise speaking with an AI and get a strict report. One app for laptop and Android.

## What it does

- **Modes:** Conversation, Solo talk, Challenge.
- **Report:** scores out of 9, reasons for lost marks, your sentences fixed, 3 things to work on.
- **History:** compares each session with your last 5.
- **Install and update:** installs from the browser and shows an "Update now" button.

## Put it online (once)

1. Go to vercel.com, choose **Add New > Project**, and import `speech_coach`.
2. Leave the framework as **Other**. No build settings or keys are needed.
3. Press **Deploy** and open the link.

## Connect the AI

Your keys are typed into the app's **Settings** and stay on that device. Never put them in this repository.

### Option A: Groq directly (easiest)
Create a key at console.groq.com/keys, paste it in Settings, and press **Test connection**.

### Option B: FreeLLMAPI (laptop)
1. Install it: https://github.com/tashfeenahmed/freellmapi
2. Add your provider keys on its **Keys** page. Include one that offers speech-to-text, such as Groq.
3. In its `.env` file add `DASHBOARD_ORIGINS=https://YOUR-APP.vercel.app` and restart it.
   (The app's Settings page shows the exact line.)
4. In the app, set both addresses to `http://localhost:3001/v1`, paste your `freellmapi-...` key, press **Test connection**.
5. If the browser asks to access your local network, allow it.

### Using FreeLLMAPI from the phone
`localhost` on a phone means the phone itself. Do **not** put FreeLLMAPI on the public internet
(its security notes warn against this). A private network such as Tailscale, which can give your
laptop a private HTTPS address, is one route; the laptop must stay on. Check Tailscale's own guide.
The simpler choice is Option A on the phone.

## Install the app

- **Laptop (Chrome or Edge):** open the link, click the install icon in the address bar.
- **Android (Chrome):** open the link, menu (three dots), **Add to Home screen** or **Install app**.

## How scoring works

- **Fluency** is calculated by the app: start at 9, then subtract for pace outside 120-160 words
  per minute, fillers, long pauses and repeated words (at most 3 marks for each).
- **Grammar, vocabulary, logic and topic** are judged by the AI. Mistakes are shown only if the
  quoted words really appear in what the app heard.
- The overall score is the average, always rounded down.
- Under 60 words there is no score.

## Limits

- Pronunciation is not scored.
- Whisper can drop "um" and "uh", so the filler count is a minimum.
- Speech-to-text can mishear you; check "Full transcript" if a mistake looks wrong.
- With model `auto`, a different AI may mark each time. Set a fixed **Marking model** for fair comparison.
- History stays on each device. Use Download/Import backup to move it.
- The app needs internet for the AI.

## For developers

    npm test                    # scoring tests
    python3 tests/e2e.py        # full browser test (needs Playwright)
    npm start                   # run at http://localhost:8080

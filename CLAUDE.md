# Notes for Claude

Speech Coach: a no-build static PWA (plain ES modules) hosted on Vercel. The owner asks for
fixes and features, tests a preview, then approves.

## Writing to the owner
Easy English. Explain technical ideas for a non-expert who knows some tech basics.

## Update steps
1. Work on a new branch. Do not push to `main` without the owner's approval.
2. Bump the version in BOTH `js/version.js` and `sw.js`, or installed apps will not update.
3. Add any new app file to `FILES` in `sw.js`.
4. Run `npm test` and `python3 tests/e2e.py`.
5. Push the branch, give the owner the Vercel preview link, merge only after approval.

## Rules
- Never commit API keys. Keys live in the user's browser storage.
- Show AI and transcript text as text only (the `h()` helper), never as HTML.
- Keep saved history readable: old sessions must still open after changes.

## Not done yet
Pronunciation scoring, history sync between devices, testing with real Groq and FreeLLMAPI.

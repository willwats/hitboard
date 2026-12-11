# Hitboard

Sports research PWA: one `index.html`, a service worker (`sw.js`), and a nightly data job (`.github/workflows/data.yml`, writes to the `data` branch).

## Releasing a change
1. Edit `index.html`.
2. Run `node scripts/release.mjs` (or `node scripts/release.mjs 393`). It bumps `sw.js` and the on-screen build label together. The phone only picks up a change when `sw.js` changes.
3. Commit with a message starting `vNNN:` using that same number, then push to `main`.

The claude.ai copy of the app is a separate published page and gets the same edit by hand.

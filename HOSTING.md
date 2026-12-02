# Putting Convertly online and sharing it on WhatsApp

Convertly for the web is a set of plain files with no server code. Everything runs in the visitor's browser, so files never get uploaded. Any free static host will work.

## Option A: Netlify Drop (easiest, about 2 minutes, free)

1. Go to **app.netlify.com/drop** and sign up (free; email or GitHub).
2. Drag this whole `web` folder onto the page.
3. Netlify gives you a link such as `https://silly-name-123.netlify.app`.
   Under **Site configuration → Change site name** you can rename it, for example `convertly-aayush.netlify.app`.
4. To update the site later, open your site in Netlify, go to **Deploys**, and drag the `web` folder onto it again.

## Option B: GitHub Pages (free; good if you already use GitHub)

1. Create a new repository, for example `convertly`. It can be public, or private with GitHub Pro.
2. Upload the contents of the `web` folder to it. `index.html` must be at the top level.
3. In the repository, go to **Settings → Pages → Source: Deploy from a branch → main / (root)**.
4. The link is `https://<your-username>.github.io/convertly/`.

## Who can open it

Anyone who has the link can open it. Nobody can find it unless you share it, because the page asks search engines not to list it. If you need a password, Netlify offers password protection on paid plans. A free alternative is to host on Cloudflare Pages and put Cloudflare Access (free for up to 50 people) in front of it, so only email addresses you approve can open it.

## Sharing on WhatsApp

Paste the link into any chat. On iPhone, Android or a computer, it opens straight in the browser. There's nothing to install.

**Add it to the home screen** so it works like an app, including offline after the first visit:
- **iPhone:** open the link in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open the link in Chrome, tap **⋮**, then **Add to Home screen** (or **Install app**).

## What works where

| | iPhone (Safari) | Android (Chrome) | Computer |
|---|---|---|---|
| Pictures to PDF, JPEG, PNG | ✓ | ✓ | ✓ |
| WEBP output | iOS 17+ | ✓ | ✓ |
| HEIC photos (iPhone and many Android cameras) | ✓ | ✓ | ✓ |
| Edit photos | ✓ | ✓ | ✓ |
| Merge PDFs, PDF to pictures | ✓ | ✓ | ✓ |
| Video convert | ✓ (saves MP4) | ✓ (MP4 or WEBM) | ✓ |
| GIF, Sound | ✓ | ✓ | ✓ |

**Notes:**
- Converting a video happens in real time, so a 1-minute clip takes about a minute. Keep the screen on while it runs.
- Phones have less memory than computers, so very large videos (several hundred MB) may fail on older phones.

## Updating

After you change any files, add an entry at the top of `js/changes.js` (it appears in the app under **What’s new**), and open `sw.js` and bump `VERSION` (for example `convertly-v7`). Then upload again. People's saved copies refresh the next time they open the link.

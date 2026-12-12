# Rollpaint (web version)

Slide the ball. Paint every tile. Waste nothing.

This is the web version of the Rollpaint iPhone game. It has the same 50 levels, the same rules and the same look,
and it runs in any phone or computer browser. It's plain HTML, CSS and JavaScript, so there's nothing to build or install.

**Live site:** `https://shokiabu.github.io/rollpaint-web/`

## How to play

- **Phone:** swipe on the board. The ball slides until it hits a wall and paints every tile it rolls over.
- **Computer:** arrow keys (or W A S D). `R` restarts, `Esc` goes back to the levels.
- Paint every floor tile to finish a level. **Tiles** counts every tile you roll over, including tiles that are
  already painted. Swipes into a wall don't count as moves.
- Stars: 3 for matching the optimal tile count, 2 for being within 25 % of it, and 1 otherwise. Finishing a level
  unlocks the next one.
- **Show solution** restarts the level and plays the best route. Use **Next step**, or **Auto** to watch it play.
- Progress is saved in the browser on that device (localStorage). It isn't shared between devices.

## 1. Run it on your Mac (and open it on your phone)

Open Terminal and run:

```sh
cd ~/Projects/Rollpaint-Web
python3 -m http.server 8000
```

- On the Mac, open <http://localhost:8000>.
- On your phone (on the **same Wi-Fi** as the Mac): find your Mac's local address with
  `ipconfig getifaddr en0` (something like `192.168.1.23`), then open `http://192.168.1.23:8000` on the phone.
  If macOS asks whether Python may accept incoming connections, click **Allow**.
- Press `Ctrl + C` in Terminal to stop the server.

Opening `index.html` by double-clicking it won't work, because browsers block loading `levels.json` from a file.
Always use the server.

**Check the levels:** `node test/replay-solutions.mjs` (or `npm test`) replays both stored solutions of every level
through the game engine. It checks that every tile gets painted and that the tile and move counts match the stored
optimal values exactly.

## 2. Publish an update

After you change something, run in Terminal:

```sh
cd ~/Projects/Rollpaint-Web
node test/replay-solutions.mjs          # optional: make sure the levels still work
git add -A
git commit -m "Describe what you changed"
git push
```

GitHub Pages rebuilds the site by itself. The update is usually live in about a minute. If your phone still shows the
old version, reload the page. If you installed it on the home screen, close the app and open it again.

## 3. Who can see it

- **The site is public.** Anyone who has the link can open and play it. There's no password.
- **The code is public too.** The GitHub repository is public, so anyone can read and copy every file, including
  the commit history and the name and email on each commit.
- **Search engines may find it.** Google and others can index public GitHub Pages sites and repositories, so people
  may come across it without being sent the link.
- The game collects no data. Progress stays in each player's own browser.

## 4. How friends install it on their phone

Send them the link. Then:

- **iPhone (Safari):** open the link in **Safari** → tap the **Share** button (square with an arrow) →
  **Add to Home Screen** → **Add**.
- **Android (Chrome):** open the link in **Chrome** → tap the **⋮** menu → **Add to Home screen** (or **Install app**)
  → **Install**.

It then opens full screen from its own icon, like an app. Each phone keeps its own progress.

## 5. Take it down or make it private

- **Turn the website off (keep the code):** on GitHub, open the repository → **Settings** → **Pages** → under
  *Build and deployment*, set the source to **None** (or click **Unpublish site**). Or from Terminal:
  `gh api -X DELETE repos/Shokiabu/rollpaint-web/pages`
- **Make the code private:** **Settings** → **General** → *Danger Zone* → **Change visibility** → **Private**.
  Or: `gh repo edit Shokiabu/rollpaint-web --visibility private --accept-visibility-change-consequences`.
  Note that on a free GitHub account, Pages doesn't work for private repositories, so making the repository private
  also takes the site offline. A paid plan can keep a site online for a private repository, but the site itself is
  still public.
- **Delete everything:** **Settings** → *Danger Zone* → **Delete this repository**. This can't be undone. Your files
  in `~/Projects/Rollpaint-Web` stay on your Mac.

Search engines may keep showing an old copy for a while after you take the site down.

## Files

```
index.html               page and screens
styles.css               look (same colors as the iOS app)
js/engine.js             game rules, ported line by line from the iOS RollpaintKit/Engine.swift
js/board.js              canvas drawing and animations (walls, paint, ball, win confetti)
js/app.js                level select, HUD, swipe/keyboard input, Show solution, saving
levels.json              the 50 levels, copied unchanged from the iOS project
manifest.webmanifest     makes Add to Home Screen work (full screen, icon, theme color)
icons/                   app icons (from the iOS app icon)
test/replay-solutions.mjs  replays every stored solution through the engine
```

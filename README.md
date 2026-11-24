# 二十四节气钟 · Solar Term Clock

A static website: no build step and no server code. Upload this whole folder to any static host
(GitHub Pages, Netlify, Vercel, Cloudflare Pages, or your own server) and `index.html` is the home page.
You can also open `index.html` straight from your computer.

- `index.html`: the page and the clock's markup
- `css/style.css`: the page shell (the clock styles are inline in the markup)
- `js/runtime.js`: a tiny renderer that keeps the page in sync
- `js/clock.js`: the clock, schedule, friends, music and animations
- `icons/`: app icon (favicon, home-screen and install icons, plus a 1024px master and the SVG source)
- `manifest.webmanifest`: lets people install it to their home screen, opening full screen
- `js/main.js`: picks the phone, tablet or desktop layout and scales it to fit the screen

All paths are relative. The only outside request is Google Fonts; without it the page falls back to system fonts.
Plans, chats and the language choice are saved in each visitor's browser (localStorage).

Optional URL settings: `?lang=en` or `?lang=zh`, and `?device=mobile|tablet|desktop` to force a layout.

# Doomsday Ticket Tracker
Node.js 22+; no browser, frontend or database required. Monitors public date-specific listings for AMB Kapali, Bengaluru, Avengers: Doomsday, English Dolby Cinema 2D, Dec 21–24 2026. Only use if permitted by BookMyShow and your host. No private APIs, CAPTCHA bypass or automated purchasing.

## Local setup
1. Fill the two blank values in `.env`. Never share the token or upload it to GitHub.
2. Run `npm install`, `npm test`, `npm run test:telegram`, then `npm run check`.
3. `npm start` runs continuously. Each unalerted date is checked sequentially, with 15 seconds between requests and at least 60 seconds between rounds. Restricted responses trigger backoff.

## Bot-Hosting.net
Create a Node.js deployment (22 or newer). Upload the project files using its file manager or CLI; use the hosting Environment Variables panel to enter TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID (the CLI may exclude .env). Set start command to `npm install && npm start` and entry file to `src/index.js` if requested. Start and inspect logs. Keep hosting active and renew if necessary. See https://bot-hosting.net/docs/deployments/startup and https://bot-hosting.net/docs/deployments/environment-variables . Retain data/state.json across restarts to suppress duplicate alerts. Do not run multiple copies.

## Important limitations
The parser is conservative and based on publicly indexed listing text, not verified live HTML. It requires a machine-readable selected date, exact movie event ID, format and enabled showtime controls. If the site uses different markup, client-only rendering, or blocks hosting IPs, checks report unknown or no confirmed show. Do not assume this means bookings are closed. Inspect manually; adapt only with permitted access. Listings do not guarantee free seats. Test against a known bookable date before relying on it (temporarily change dates in src/index.js and use a separate state file or delete test state). No live Telegram or hosting test was performed. Health alerts follow three failed rounds. One notification per date; exits when all dates are alerted or past. No Telegram command listener is included. The bot may miss a listing if the site changes. Polling is not instantaneous.

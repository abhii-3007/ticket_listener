import 'dotenv/config';
import { writeFile, readFile, rename, mkdir } from 'fs/promises';
import { writeFileSync, renameSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import http from 'http';
import { fetchPage } from './fetcher.js';
import { checkTicketAvailability } from './parser.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATE_PATH = join(__dirname, '../data/state.json');

// --- CONFIGURATION ---
const BASE_URL = process.env.BASE_URL || 'https://in.bookmyshow.com/cinemas/bengaluru/amb-cinemas-kapali-bengaluru/buytickets/ACKB/';
const TARGET_DATES = (process.env.TARGET_DATES || '20261221,20261222,20261223,20261224').split(',').map(d => d.trim());
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const DRY_RUN = process.argv.includes('--dry-run');
const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_MS || '1800000', 10);
const SEND_STATUS_UPDATES = process.env.SEND_STATUS_UPDATES !== 'false';

// --- STATE MANAGEMENT (Bulletproof Atomic Writes) ---
let state = {};

async function loadState() {
  try {
    const data = await readFile(STATE_PATH, 'utf8');
    state = JSON.parse(data);
    if (!state.alertedDates) state.alertedDates = []; // Initialize per-date tracking
  } catch (err) {
    state = { alertedDates: [] };
  }
}

async function saveState(newState) {
  const dir = dirname(STATE_PATH);
  await mkdir(dir, { recursive: true });
  const tempPath = STATE_PATH + '.tmp';
  await writeFile(tempPath, JSON.stringify(newState, null, 2), 'utf8');
  await rename(tempPath, STATE_PATH);
}

function saveStateSync(newState) {
  const dir = dirname(STATE_PATH);
  mkdirSync(dir, { recursive: true });
  const tempPath = STATE_PATH + '.tmp';
  writeFileSync(tempPath, JSON.stringify(newState, null, 2), 'utf8');
  renameSync(tempPath, STATE_PATH);
}

// --- TELEGRAM ALERTING ---
async function sendTelegramAlert(message) {
  if (DRY_RUN || !TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log(JSON.stringify({ level: 'info', event: 'telegram_dry_run' }));
    return;
  }
  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: message, parse_mode: 'Markdown' }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    
    if (!response.ok) throw new Error(`Telegram API ${response.status}`);
    console.log(JSON.stringify({ level: 'info', event: 'telegram_sent' }));
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'telegram_failed', message: err.message }));
  }
}

// --- STATUS UPDATE ---
async function sendStatusUpdate(status, details = '') {
  if (!SEND_STATUS_UPDATES || !TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) return;
  
  const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const nextCheck = new Date(Date.now() + POLL_INTERVAL_MS).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  
  const statusEmoji = status === 'tickets_found' ? '🎟️' : '✅';
  const statusText = status === 'tickets_found' ? 'TICKETS FOUND!' : 'No tickets available yet';
  
  const message = `${statusEmoji} *Status Update*\n\n` +
                  `*Time:* ${now}\n` +
                  `*Status:* ${statusText}\n` +
                  `${details ? `*Details:* ${details}\n` : ''}` +
                  `*Next Check:* ${nextCheck}\n\n` +
                  `🔗 [BookMyShow Base](${BASE_URL})`;
  
  await sendTelegramAlert(message);
}

// --- ANTI-CRASH & GRACEFUL SHUTDOWN ---
let isShuttingDown = false;

const gracefulShutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(JSON.stringify({ level: 'info', event: 'shutdown_initiated', signal, uptime_seconds: process.uptime() }));
  try {
    await saveState(state);
    console.log(JSON.stringify({ level: 'info', event: 'state_saved' }));
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', event: 'state_save_failed', message: err.message }));
  }
  process.exit(0);
};

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('uncaughtException', (err) => {
  console.error(JSON.stringify({ level: 'fatal', event: 'uncaught_exception', message: err.message }));
  saveStateSync(state);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error(JSON.stringify({ level: 'fatal', event: 'unhandled_rejection', reason: String(reason) }));
  saveStateSync(state);
  process.exit(1);
});

// --- KEEP-ALIVE HEARTBEAT & SERVER ---
setInterval(() => {
  if (!isShuttingDown) {
    console.log(JSON.stringify({ 
      level: 'info', event: 'heartbeat', uptime_seconds: Math.floor(process.uptime()), 
      memory_mb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024), status: 'monitoring' 
    }));
  }
}, 5 * 60 * 1000);

const KEEP_ALIVE_PORT = process.env.PORT || 3000;
const keepAliveServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Doomsday Ticket Tracker is alive and monitoring 4 dates.');
});
keepAliveServer.listen(KEEP_ALIVE_PORT, () => {
  console.log(JSON.stringify({ level: 'info', event: 'keep_alive_server_started', port: KEEP_ALIVE_PORT }));
});

// --- MAIN MONITORING LOOP ---
async function monitor() {
  await loadState();
  console.log(JSON.stringify({ 
    level: 'info', event: 'service_started', dry_run: DRY_RUN, fetch_mode: process.env.FETCH_MODE || 'http',
    poll_interval_ms: POLL_INTERVAL_MS, target_dates: TARGET_DATES
  }));

  let attemptCount = 0;
  const MAX_BACKOFF_MS = 30 * 60 * 1000;

    while (!isShuttingDown) {
    try {
      attemptCount++;
      console.log(JSON.stringify({ level: 'info', event: 'check_cycle_started', attempt: attemptCount }));

      let availableShows = [];
      let successfulChecks = 0;

      // Loop through all dates
      for (const date of TARGET_DATES) {
        const currentUrl = `${BASE_URL}${date}`;
        console.log(JSON.stringify({ level: 'info', event: 'checking_date', date, url: currentUrl }));

        const fetchResult = await fetchPage(currentUrl);

        if (fetchResult.error === 'access-restricted') {
          console.log(JSON.stringify({ level: 'warn', event: 'access-restricted', date }));
          // If Cloudflare blocks, it will block all. Break and backoff.
          const delay = Math.min(MAX_BACKOFF_MS, (1000 * 60) * Math.pow(2, Math.min(attemptCount, 5)) + Math.random() * 5000);
          await new Promise(r => setTimeout(r, delay));
          break; // Break the for-loop, go to next while iteration
        }

        if (fetchResult.error) {
          // Single date failure (e.g., HTTP 500 because no shows are scheduled yet). 
          // Log it, but DO NOT delay or break. Just skip to the next date.
          console.log(JSON.stringify({ level: 'warn', event: 'date_unavailable_or_error', date, error: fetchResult.error, message: fetchResult.message }));
          continue; 
        }

        successfulChecks++;
        
        // Parse the HTML for this specific date
        const parseResult = checkTicketAvailability(fetchResult.body, date);
        
        if (parseResult.available) {
          availableShows.push({ date, details: parseResult.details });
        }
      }

      // --- ALERT LOGIC (Per-Date Deduplication) ---
      if (!state.alertedDates) state.alertedDates = [];
      
      // Find dates that have tickets but haven't alerted us yet
      const newAvailableDates = availableShows.filter(show => !state.alertedDates.includes(show.date));

      if (newAvailableDates.length > 0) {
        const showDetails = newAvailableDates.map(s => `📅 *${s.date}* : ${s.details}`).join('\n');
        const msg = `🎟️ *TICKETS FOUND!* \n\nMovie: Avengers: Doomsday\nCinema: AMB Cinemas Kapali (ACKB)\n\n${showDetails}\n\n🔗 Check now: ${BASE_URL}`;
        
        await sendTelegramAlert(msg);
        
        // Update state to prevent spamming for these specific dates
        newAvailableDates.forEach(s => state.alertedDates.push(s.date));
        await saveState(state);
        
        await sendStatusUpdate('tickets_found', `New tickets found on ${newAvailableDates.length} date(s)`);
      } else {
        // ALWAYS send a status update at the end of the cycle
        const statusMsg = successfulChecks === 0 
          ? `All dates failed to load. Check ScraperAPI credits or if dates are valid.` 
          : `Checked ${successfulChecks}/${TARGET_DATES.length} dates. No new confirmed shows.`;
          
        await sendStatusUpdate('no_tickets', statusMsg);
      }

      attemptCount = 0; // Reset backoff on successful cycle completion
      await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));  

    } catch (err) {
      console.error(JSON.stringify({ level: 'error', event: 'loop_crash', message: err.message }));
      await new Promise(r => setTimeout(r, 30000));
    }
  }
}

monitor();
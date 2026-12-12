import 'dotenv/config';
import { writeFile, readFile, rename } from 'fs/promises';
import { writeFileSync, renameSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { fetchPage } from './fetcher.js';
import { checkTicketAvailability } from './parser.js'; // Import the parser

const __dirname = dirname(fileURLToPath(import.meta.url));
const STATE_PATH = join(__dirname, '../data/state.json');
const TARGET_URL = process.env.TARGET_URL || 'https://in.bookmyshow.com/bengaluru/movies/avengers-doomsday/ET00000000';
const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const DRY_RUN = process.argv.includes('--dry-run');
const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_MS || '1800000', 10); // 30 mins default
const SEND_STATUS_UPDATES = process.env.SEND_STATUS_UPDATES !== 'false'; // Default true

// --- STATE MANAGEMENT (Atomic Writes) ---
let state = {};

async function loadState() {
  try {
    const data = await readFile(STATE_PATH, 'utf8');
    state = JSON.parse(data);
  } catch (err) {
    state = {}; // Initialize empty if missing
  }
}

async function saveState(newState) {
  const tempPath = STATE_PATH + '.tmp';
  await writeFile(tempPath, JSON.stringify(newState, null, 2), 'utf8');
  await rename(tempPath, STATE_PATH);
}

function saveStateSync(newState) {
  const tempPath = STATE_PATH + '.tmp';
  writeFileSync(tempPath, JSON.stringify(newState, null, 2), 'utf8');
  renameSync(tempPath, STATE_PATH);
}

// --- TELEGRAM ALERTING ---
async function sendTelegramAlert(message) {
  if (DRY_RUN || !TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log(JSON.stringify({ level: 'info', event: 'telegram_dry_run', message }));
    return;
  }
  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000); // 5s timeout for Telegram API
    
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

// --- STATUS UPDATE (Sends message after every check) ---
async function sendStatusUpdate(status, details = '') {
  if (!SEND_STATUS_UPDATES || !TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) return;
  
  const now = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const nextCheck = new Date(Date.now() + POLL_INTERVAL_MS).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  
  const statusEmoji = status === 'tickets_found' ? '🎟️' : '✅';
  const statusText = status === 'tickets_found' ? 'TICKETS FOUND!' : 'No tickets available';
  
  const message = `${statusEmoji} *Status Update*\n\n` +
                  `*Time:* ${now}\n` +
                  `*Status:* ${statusText}\n` +
                  `${details ? `*Details:* ${details}\n` : ''}` +
                  `*Next Check:* ${nextCheck}\n\n` +
                  `🔗 [BookMyShow](${TARGET_URL})`;
  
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
  console.error(JSON.stringify({ level: 'fatal', event: 'uncaught_exception', message: err.message, stack: err.stack }));
  saveStateSync(state); // Sync fallback to preserve state before crash
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error(JSON.stringify({ level: 'fatal', event: 'unhandled_rejection', reason: String(reason) }));
  saveStateSync(state);
  process.exit(1);
});

// --- KEEP-ALIVE HEARTBEAT ---
setInterval(() => {
  if (!isShuttingDown) {
    console.log(JSON.stringify({ 
      level: 'info', 
      event: 'heartbeat', 
      uptime_seconds: Math.floor(process.uptime()), 
      memory_mb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      status: 'monitoring' 
    }));
  }
}, 5 * 60 * 1000); // Every 5 minutes

// --- MAIN MONITORING LOOP ---
async function monitor() {
  await loadState();
  console.log(JSON.stringify({ 
    level: 'info', 
    event: 'service_started', 
    dry_run: DRY_RUN, 
    fetch_mode: process.env.FETCH_MODE || 'http',
    poll_interval_ms: POLL_INTERVAL_MS 
  }));

  let attemptCount = 0;
  const MAX_BACKOFF_MS = 30 * 60 * 1000; // 30 minutes

  while (!isShuttingDown) {
    try {
      attemptCount++;
      console.log(JSON.stringify({ level: 'info', event: 'check_started', attempt: attemptCount, url: TARGET_URL }));

      const fetchResult = await fetchPage(TARGET_URL);

      if (fetchResult.error === 'access-restricted') {
        const today = new Date().toISOString().split('T')[0];
        const alertKey = `403_alert_${today}`;
        
        if (!state[alertKey]) {
          const msg = `⚠️ *Access Restricted (403)*\n\nBookMyShow's Cloudflare is blocking the hosting provider's datacenter IP.\n\nAction: Check manually or use BMS "Notify Me". Tracker is in exponential backoff.`;
          await sendTelegramAlert(msg);
          state[alertKey] = true;
          await saveState(state);
        }
        
        const delay = Math.min(MAX_BACKOFF_MS, (1000 * 60) * Math.pow(2, Math.min(attemptCount, 5)) + Math.random() * 5000);
        console.log(JSON.stringify({ level: 'warn', event: 'access-restricted', backoff_ms: delay }));
        await new Promise(r => setTimeout(r, delay));
        continue;
      }

      if (fetchResult.error) {
        console.error(JSON.stringify({ level: 'error', event: 'fetch_failed', error: fetchResult.error, message: fetchResult.message }));
        await new Promise(r => setTimeout(r, 60000)); // 1 min backoff on generic errors
        continue;
      }

      // --- PARSER LOGIC ---
      const parseResult = checkTicketAvailability(fetchResult.body, TARGET_URL);

      if (parseResult.available) {
        const alertKey = 'tickets_found_alert';
        
        // Send urgent alert only once
        if (!state[alertKey]) {
          const msg = `🎟️ *TICKETS FOUND!* \n\nMovie: Avengers: Doomsday\nCinema: AMB Cinemas Kapali (ACKB)\nDetails: ${parseResult.details}\n\n🔗 Check now: ${TARGET_URL}`;
          await sendTelegramAlert(msg);
          
          state[alertKey] = true;
          await saveState(state);
          console.log(JSON.stringify({ level: 'info', event: 'alert_sent', reason: parseResult.reason }));
        }
        
        // Send status update
        await sendStatusUpdate('tickets_found', parseResult.details);
        
      } else {
        // Send status update for "no tickets"
        await sendStatusUpdate('no_tickets', parseResult.reason);
      }

      attemptCount = 0; // Reset backoff on successful check
      
      // Wait for the next poll interval
      await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));  

    } catch (err) {
      console.error(JSON.stringify({ level: 'error', event: 'loop_crash', message: err.message, stack: err.stack }));
      await new Promise(r => setTimeout(r, 30000)); // 30s backoff before retrying loop
    }
  }
}

monitor();
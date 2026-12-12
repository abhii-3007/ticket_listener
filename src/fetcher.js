import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));

export async function fetchPage(url, mode = process.env.FETCH_MODE || 'http') {
  // 1. Local Fixture Mode (For offline parser testing)
  if (mode === 'fixture') {
    const html = await readFile(join(__dirname, '../bms-test.html'), 'utf-8');
    return { status: 200, body: html, error: null };
  }

  // 2. Success Fixture Mode (For interview demo of the full alert pipeline)
  if (mode === 'success_fixture') {
    const html = await readFile(join(__dirname, '../bms-success.html'), 'utf-8');
    return { status: 200, body: html, error: null };
  }

  // 3. Browser Mode (Local debugging only, guarded for Bot-Hosting.net)
  if (mode === 'browser') {
    let playwright;
    try {
      playwright = await import('playwright');
    } catch (err) {
      return { 
        status: 500, 
        body: null, 
        error: 'playwright_missing', 
        message: 'Playwright not installed. Run `npm install playwright` locally, or use FETCH_MODE=http.' 
      };
    }
    const { chromium } = playwright;
    const browser = await chromium.launch({ headless: process.env.HEADLESS !== 'false' });
    const page = await browser.newPage();
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      const body = await page.content();
      return { status: 200, body, error: null };
    } catch (err) {
      return { status: 500, body: null, error: 'browser_failed', message: err.message };
    } finally {
      await browser.close();
    }
  }

  // 4. Default: HTTP Mode (Lightweight, Bot-Hosting.net compatible)
  try {
    let fetchUrl = url;
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5'
    };

    // --- SCRAPERAPI INTEGRATION ---
    const scraperApiKey = process.env.SCRAPER_API_KEY;
    if (scraperApiKey) {
      // Route through ScraperAPI to handle Cloudflare, TLS fingerprinting, and JS rendering
      fetchUrl = `http://api.scraperapi.com?api_key=${scraperApiKey}&url=${encodeURIComponent(url)}&render=true`;
      console.log(JSON.stringify({ level: 'info', event: 'using_scraperapi', target: url }));
    }

    const response = await fetch(fetchUrl, { headers });
    
    // HARD RULE: Do NOT bypass Cloudflare manually. Treat 403 as access-restricted.
    // (If ScraperAPI is active, it handles this. If not, we respect the 403 and back off).
    if (response.status === 403) {
      return { status: 403, body: null, error: 'access-restricted', message: 'Cloudflare 403 Forbidden. Datacenter IP blocked.' };
    }
    
    if (!response.ok) {
      return { status: response.status, body: null, error: 'http_error', message: `HTTP ${response.status}` };
    }
    
    return { status: 200, body: await response.text(), error: null };
  } catch (err) {
    return { status: 500, body: null, error: 'network_error', message: err.message };
  }
}
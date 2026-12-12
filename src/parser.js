import { parse as parseHtml } from 'node-html-parser';

const DEFAULT_TARGET = {
  cinema: /AMB Cinemas Kapali/i,
  movie: /Avengers\s*:\s*Doomsday/i,
  language: /\bEnglish\b/i,
  format: /\bDOLBY\s+CINEMA\s+2D\b/i,
};

function extractText(node) {
  if (!node) return '';
  if (node.nodeType === 3) return node.rawText || '';
  if (!node.childNodes || node.childNodes.length === 0) return '';
  return node.childNodes.map(extractText).join(' ').replace(/\s+/g, ' ').trim();
}

function isBlockedPage(pageTitle, visibleText) {
  if (/attention required|just a moment|access denied|cloudflare/i.test(pageTitle)) {
    return true;
  }
  return /sorry,\s*you have been blocked|attention required!\s*\|\s*cloudflare|checking your browser before accessing|access denied/i.test(
    visibleText
  );
}

function verifyDate(root, body, date) {
  const day = Number(date.slice(-2));
  const dateSelectors = [
    '[aria-selected="true"]',
    '[aria-current="date"]',
    '[aria-current="true"]',
    '[data-selected="true"]',
    '[data-active="true"]',
    '.date-selected',
  ].join(',');

  // Only consider active elements that actually look like a date pill
  const dateLikeActiveEls = body.querySelectorAll(dateSelectors).filter((el) => {
    const s = extractText(el);
    return /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/i.test(s);
  });

  if (dateLikeActiveEls.length > 0) {
    return dateLikeActiveEls.some((el) => {
      const s = extractText(el);
      return (
        new RegExp(`(?:^|\\D)${day}\\s*Dec(?:ember)?\\b`, 'i').test(s) ||
        new RegExp(`\\bDec(?:ember)?\\s*${day}(?:\\D|$)`, 'i').test(s)
      );
    });
  }

  // Fallback for BMS pages where date pills use styled-components without ARIA attributes
  const canonical = root.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
  return canonical.endsWith(`/${date}`);
}

function extractShowtimes(container) {
  const times = new Set();
  const controls = container.querySelectorAll('button, a, [role="button"]');

  for (const ctrl of controls) {
    const ariaLabel = ctrl.getAttribute('aria-label') || '';
    const titleAttr = ctrl.getAttribute('title') || '';
    const disabled =
      ctrl.hasAttribute('disabled') ||
      ctrl.getAttribute('aria-disabled') === 'true' ||
      /\bdisabled\b/i.test(ctrl.getAttribute('class') || '');

    const text = extractText(ctrl);
    const meta = `${text} ${ariaLabel} ${titleAttr}`;
    if (disabled || /sold out|house full|unavailable/i.test(meta)) continue;

    // Prefer BookMyShow's explicit aria-label="Book 03:40 PM", fallback to button text
    const fromLabel = ariaLabel.match(/\bBook\s+(\d{1,2}:\d{2}\s*(?:AM|PM))\b/i);
    const fromText = text.match(/^(\d{1,2}:\d{2}\s*(?:AM|PM))\b/i);
    const match = fromLabel || fromText;

    if (match) times.add(match[1].replace(/\s+/g, ' ').toUpperCase());
  }

  return [...times];
}

export function parse(html, date, target = DEFAULT_TARGET) {
  if (!html) {
    return { status: 'access-restricted', times: [] };
  }

  const root = parseHtml(html);
  const pageTitle = extractText(root.querySelector('title'));

  // Remove non-listing sections before inspecting visible text
  root
    .querySelectorAll('script, style, footer, header, nav, aside, noscript')
    .forEach((el) => el.remove());

  const mainOrBody = root.querySelector('main') || root.querySelector('body') || root;
  const visibleText = extractText(mainOrBody);

  if (isBlockedPage(pageTitle, visibleText)) {
    return { status: 'access-restricted', times: [] };
  }

  const searchableText = `${pageTitle} ${visibleText}`;
  const hasCinema = target.cinema.test(searchableText);
  const hasVenueMarkers =
    /Select Show Timings|Select Price Range|Showtimes|AVAILABLE|FAST FILLING/i.test(searchableText) ||
    Boolean(mainOrBody.querySelector('.ReactVirtualized__Grid'));

  if (!hasCinema || !hasVenueMarkers) {
    return { status: 'unknown', times: [] };
  }

  if (!verifyDate(root, mainOrBody, date)) {
    return { status: 'unknown-date', times: [] };
  }

  // Path 1: Real BookMyShow ReactVirtualized listing rows
  const virtualContainer = mainOrBody.querySelector('.ReactVirtualized__Grid__innerScrollContainer');
  if (virtualContainer) {
    const times = new Set();
    for (const row of virtualContainer.childNodes) {
      if (row.nodeType !== 1) continue;
      const rowText = extractText(row);
      if (
        target.movie.test(rowText) &&
        target.language.test(rowText) &&
        target.format.test(rowText)
      ) {
        extractShowtimes(row).forEach((t) => times.add(t));
      }
    }
    return {
      status: times.size > 0 ? 'listed' : 'no-confirmed-show',
      times: [...times],
    };
  }

  // Path 2: Generic/semantic DOM fallback (also covers synthetic unit tests)
  const times = new Set();
  const candidates = mainOrBody.querySelectorAll('a, h1, h2, h3, h4');

  for (const el of candidates) {
    const titleText = extractText(el);
    if (!target.movie.test(titleText) || titleText.length > 120) continue;

    let container = el.parentNode;
    for (let depth = 0; depth < 7 && container; depth += 1, container = container.parentNode) {
      const tag = container.rawTagName?.toLowerCase();
      if (!tag || tag === 'main' || tag === 'body' || tag === 'html') break;

      const otherMovies = container
        .querySelectorAll('a[href*="/buytickets/"], a[href*="/movies/"]')
        .filter((link) => {
          const t = extractText(link);
          return t.length > 2 && !target.movie.test(t) && !/^\d{1,2}:\d{2}\s*(AM|PM)$/i.test(t);
        });
      if (otherMovies.length > 0) break;

      const blockText = extractText(container);
      if (!target.language.test(blockText) || !target.format.test(blockText)) continue;

      extractShowtimes(container).forEach((t) => times.add(t));
      if (times.size > 0) break;
    }
  }

  return {
    status: times.size > 0 ? 'listed' : 'no-confirmed-show',
    times: [...times],
  };
}
// ==========================================
// BRIDGE: Export for src/index.js compatibility
// ==========================================
export function checkTicketAvailability(html, targetUrl) {
  // Extract date from URL (e.g., .../20261221) or default to Dec 21, 2026
  const dateMatch = targetUrl.match(/\/(\d{8})/);
  const date = dateMatch ? dateMatch[1] : '20261221'; 
  
  const result = parse(html, date, DEFAULT_TARGET);
  
  if (result.status === 'access-restricted') {
    return { available: false, reason: 'cloudflare_blocked' };
  }
  if (result.status === 'unknown' || result.status === 'unknown-date') {
    return { available: false, reason: result.status };
  }
  if (result.status === 'listed' && result.times.length > 0) {
    return { 
      available: true, 
      reason: 'tickets_available', 
      details: `Showtimes: ${result.times.join(', ')}` 
    };
  }
  
  return { available: false, reason: 'no_confirmed_show', details: result.status };
}
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from '../src/parser.js';

const buildHtml = ({
  day = 21,
  movie = 'Avengers: Doomsday',
  lang = 'English',
  format = 'DOLBY CINEMA 2D',
  disabled = '',
  extraBody = '',
  footer = '',
} = {}) => `
  <html>
    <head>
      <script src="https://static.cloudflareinsights.com/beacon.min.js"></script>
    </head>
    <body>
      <h1>AMB Cinemas Kapali</h1>
      <div>Select Show Timings</div>
      <button aria-selected="true">Mon ${day} Dec</button>
      <section class="movie-card">
        <a href="/buytickets/ET00526329">${movie}</a>
        <p>${lang}</p>
        <p>${format}</p>
        <button ${disabled}>08:30 AM</button>
      </section>
      ${extraBody}
      <footer>${footer}</footer>
    </body>
  </html>
`;

test('matching listing', () => {
  assert.deepEqual(parse(buildHtml(), '20261221'), {
    status: 'listed',
    times: ['08:30 AM'],
  });
});

test('wrong date', () => {
  assert.equal(parse(buildHtml({ day: 20 }), '20261221').status, 'unknown-date');
});

test('wrong format', () => {
  assert.equal(parse(buildHtml({ format: 'IMAX 2D' }), '20261221').status, 'no-confirmed-show');
});

test('disabled listing', () => {
  assert.equal(parse(buildHtml({ disabled: 'disabled' }), '20261221').status, 'no-confirmed-show');
});

test('blocked Cloudflare response', () => {
  assert.equal(
    parse('<html><title>Attention Required! | Cloudflare</title><body>Access denied</body></html>', '20261221').status,
    'access-restricted'
  );
});

test('regression: ignores Avengers: Doomsday in footer when Dune has Dolby Cinema 2D', () => {
  const html = buildHtml({
    movie: 'Dune: Part Three (UA16+)',
    lang: 'English',
    format: 'DOLBY CINEMA 2D',
    footer: '<div>MOVIES NOW SHOWING <a href="/movies/avengers">Avengers: Doomsday</a></div>',
  });
  assert.deepEqual(parse(html, '20261221'), {
    status: 'no-confirmed-show',
    times: [],
  });
});

test('regression: prevents cross-movie bleed between sibling cards', () => {
  const html = buildHtml({
    movie: 'Avengers: Doomsday',
    lang: 'Hindi',
    format: '2D',
    extraBody: `
      <section class="movie-card">
        <a href="/buytickets/ET00999999">Dune: Part Three</a>
        <p>English</p>
        <p>DOLBY CINEMA 2D</p>
        <button>10:30 PM</button>
      </section>
    `,
  });
  assert.equal(parse(html, '20261221').status, 'no-confirmed-show');
});

test('matches real BookMyShow ReactVirtualized markup when Avengers is listed', () => {
  const realStyleHtml = `
    <html>
      <head>
        <title>AMB Cinemas Kapali: Bengaluru | Movie Showtimes - BookMyShow</title>
        <link rel="canonical" href="https://in.bookmyshow.com/cinemas/bengaluru/amb-cinemas-kapali-bengaluru/buytickets/ACKB/20261221">
      </head>
      <body>
        <main>
          <span>AVAILABLE</span>
          <div class="ReactVirtualized__Grid__innerScrollContainer" role="row">
            <div>
              <a href="/movies/bengaluru/avengers-doomsday-dolby-cinema-2d/ET00526329">Avengers: Doomsday (UA16+)</a>
              <div><a href="/explore/movies?languages=english">English</a><span>, DOLBY CINEMA 2D</span></div>
              <div role="button" aria-label="Book 03:40 PM"><div><span>03:40 PM</span></div><span>DOLBY CINEMAS</span></div>
              <div role="button" aria-label="Book 10:30 PM"><div><span>10:30 PM</span></div><span>DOLBY CINEMAS</span></div>
            </div>
          </div>
        </main>
      </body>
    </html>
  `;
  assert.deepEqual(parse(realStyleHtml, '20261221'), {
    status: 'listed',
    times: ['03:40 PM', '10:30 PM'],
  });
});

test('regression: real bms-test.html parses cleanly as no-confirmed-show', (t) => {
  if (!existsSync('bms-test.html')) {
    t.skip('bms-test.html not present');
    return;
  }
  const realHtml = readFileSync('bms-test.html', 'utf8');
  assert.deepEqual(parse(realHtml, '20261221'), {
    status: 'no-confirmed-show',
    times: [],
  });
});
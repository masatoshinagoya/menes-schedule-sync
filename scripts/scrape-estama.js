/**
 * Reads today's (or a given date's) therapist attendance schedule from
 * エステ魂 (estama.jp) admin panel and writes it to data/schedule.json
 * in the common format:
 *
 *   { "date": "YYYY-MM-DD", "schedule": [{ therapist, start, end }, ...] }
 *
 * Credentials come from env vars ESTAMA_USERNAME / ESTAMA_PASSWORD
 * (set as GitHub Secrets in Actions, or in a local untracked .env for testing).
 *
 * The schedule page has no direct "?date=" param: it takes a `week` (7-day
 * block offset) and `days` (0-6 offset within that block), so a target date
 * is converted to those two numbers relative to "today" in Asia/Tokyo. Only
 * today or future dates are viewable (site has no past view).
 *
 * Quirk confirmed from the site's own day-picker links (debug/schedule-page.html):
 * for week=0, days=0..6 map to (yesterday, today, tomorrow, ...) - i.e. `days`
 * is anchored one day *before* today, not at today. So the offset fed into
 * week/days must be diffDays + 1, not diffDays (see scheduleParamsForDate).
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const { slotsToRanges } = require('../lib/slots');

const LOGIN_URL = 'https://estama.jp/login/';
const SCHEDULE_URL = 'https://estama.jp/admin/schedule/';

const USERNAME = process.env.ESTAMA_USERNAME;
const PASSWORD = process.env.ESTAMA_PASSWORD;

const OUT_PATH = path.join(__dirname, '..', 'data', 'schedule.json');

function targetDate() {
  const arg = process.argv[2];
  if (arg) return arg;
  return tokyoTodayISO();
}

function tokyoTodayISO() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseISODateUTC(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function scheduleParamsForDate(targetISO) {
  const today = tokyoTodayISO();
  const diffDays = Math.round((parseISODateUTC(targetISO) - parseISODateUTC(today)) / 86400000);
  if (diffDays < 0) {
    throw new Error(
      `Target date ${targetISO} is before today (${today}); the schedule page only shows today onward.`
    );
  }
  // days=0 on the site is yesterday, not today, so shift by one before splitting.
  const offset = diffDays + 1;
  const week = Math.floor(offset / 7);
  const days = offset - week * 7;
  return { week, days };
}

const DEBUG_DIR = process.env.SCRAPE_DEBUG_DIR || path.join(__dirname, '..', 'debug');

async function dumpDebug(page, label) {
  if (!DEBUG_DIR) return;
  fs.mkdirSync(DEBUG_DIR, { recursive: true });
  await fs.promises.writeFile(path.join(DEBUG_DIR, `${label}.html`), await page.content());
  await page.screenshot({ path: path.join(DEBUG_DIR, `${label}.png`), fullPage: true });
}

async function login(page) {
  try {
    await page.goto(LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  } catch (err) {
    await dumpDebug(page, 'login-goto-error');
    throw err;
  }
  await dumpDebug(page, 'login-page');

  try {
    await page.fill('#inputEmail', USERNAME);
    await page.fill('#inputPassword', PASSWORD);

    // The submit control is a JS-driven <a class="send-post"> (ajax login,
    // not a real form submit), so give the eventual redirect extra time.
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }),
      page.click('a.send-post'),
    ]);
  } catch (err) {
    await dumpDebug(page, 'login-error');
    throw err;
  }

  if (!(await page.$('a[href="/post/logout/"]'))) {
    await dumpDebug(page, 'login-failed');
    throw new Error('Login appears to have failed (no logout link found on landing page).');
  }

  await dumpDebug(page, 'login-success');
}

async function scrapeSchedule(page, date) {
  const { week, days } = scheduleParamsForDate(date);
  const url = `${SCHEDULE_URL}?view=daily&week=${week}&days=${days}`;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  } catch (err) {
    await dumpDebug(page, 'schedule-goto-error');
    throw err;
  }
  await dumpDebug(page, 'schedule-page');

  // Therapist columns are identified by a shared data-idx between the
  // header cell and each row's cell (not by column position).
  const therapists = await page.$$eval('table.l-work_schedule_table thead th.th_sce', (ths) =>
    ths.map((th) => ({
      idx: th.dataset.idx,
      // Header text is e.g. "琉々（るる）"; drop the parenthesized reading.
      name: (th.querySelector('span')?.textContent ?? '').trim().replace(/[（(].*$/, ''),
    }))
  );

  const rows = await page.$$eval('table.l-work_schedule_table tbody tr', (trs) =>
    trs.map((tr) => ({
      time: tr.querySelector('th')?.textContent.trim() ?? '',
      cells: Array.from(tr.querySelectorAll('td.l-work_schedule_cell')).map((td) => ({
        idx: td.dataset.idx,
        // "○" = available; unavailable is rendered as "─" (full-width dash).
        available: td.textContent.trim() === '○',
      })),
    }))
  );

  const times = rows.map((r) => r.time);
  const slotsByIdx = new Map(therapists.map((t) => [t.idx, []]));
  for (const row of rows) {
    for (const cell of row.cells) {
      slotsByIdx.get(cell.idx)?.push(cell.available);
    }
  }

  return {
    times,
    therapists: therapists.map((t) => ({ name: t.name, slots: slotsByIdx.get(t.idx) ?? [] })),
  };
}

async function main() {
  if (!USERNAME || !PASSWORD) {
    throw new Error('ESTAMA_USERNAME and ESTAMA_PASSWORD environment variables are required.');
  }

  const date = targetDate();
  const browser = await chromium.launch();
  const page = await browser.newPage();

  try {
    await login(page);
    const { times, therapists } = await scrapeSchedule(page, date);

    const schedule = [];
    for (const { name, slots } of therapists) {
      for (const range of slotsToRanges(times, slots)) {
        schedule.push({ therapist: name, start: range.start, end: range.end });
      }
    }

    const output = { date, schedule };
    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2) + '\n');
    console.log(`Wrote ${schedule.length} schedule entries for ${date} to ${OUT_PATH}`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

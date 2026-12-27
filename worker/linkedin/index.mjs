import fs from "node:fs";
import fsp from "node:fs/promises";
import { chromium } from "patchright";

const APP_URL = (process.env.INTERNAL_APP_URL || "http://app:3401").replace(
  /\/$/,
  "",
);
const TOKEN = (process.env.INTERNAL_API_TOKEN || "").trim();
const SOURCE = "linkedin";
const PROFILE_DIR = process.env.LINKEDIN_PROFILE_DIR || "/data/profile";
const CHROMIUM_PATH = process.env.CHROMIUM_PATH || "/usr/bin/chromium";

const INTERVAL_MINUTES = positiveNumber(
  process.env.LINKEDIN_CHECK_INTERVAL_MINUTES,
  60,
);
const JITTER_MINUTES = positiveNumber(
  process.env.LINKEDIN_CHECK_JITTER_MINUTES,
  5,
  0,
);
const MAX_JOBS_PER_CHECK = positiveNumber(
  process.env.LINKEDIN_MAX_JOBS_PER_CHECK,
  25,
);
const JOB_PAUSE_MIN_MS =
  positiveNumber(process.env.LINKEDIN_JOB_PAUSE_MIN_SECONDS, 45) * 1000;
const JOB_PAUSE_MAX_MS = Math.max(
  JOB_PAUSE_MIN_MS,
  positiveNumber(process.env.LINKEDIN_JOB_PAUSE_MAX_SECONDS, 90) * 1000,
);

if (!TOKEN || TOKEN.startsWith("change-me")) {
  console.error("[worker] INTERNAL_API_TOKEN не задано");
  process.exit(1);
}

function positiveNumber(raw, fallback, minimum = 1) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < minimum) return fallback;
  return value;
}

function log(...args) {
  console.log(`[${new Date().toISOString()}]`, ...args);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min));
}

function oneLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function cleanJobText(text) {
  return String(text ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function api(path, { method = "GET", body, timeoutMs = 30000 } = {}) {
  const response = await fetch(`${APP_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // залишаємо json = null
  }

  if (!response.ok) {
    const message =
      json?.error ||
      json?.message ||
      text.slice(0, 300) ||
      `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.body = json;
    throw error;
  }

  return json;
}

async function reportRun({
  status,
  message = "",
  found = 0,
  analyzed = 0,
  recommended = 0,
  startedAt = null,
}) {
  try {
    await api("/api/internal/auto-search/runs", {
      method: "POST",
      timeoutMs: 20000,
      body: {
        source: SOURCE,
        status,
        message: String(message).slice(0, 1900),
        found,
        analyzed,
        recommended,
        ...(startedAt
          ? { startedAt: new Date(startedAt).toISOString() }
          : {}),
      },
    });
  } catch (error) {
    log(`не вдалося надіслати статус циклу: ${error.message}`);
  }
}

async function launchBrowser() {
  fs.mkdirSync(PROFILE_DIR, { recursive: true });

  const options = {
    headless: false,
    viewport: null,
    locale: "uk-UA",
    timezoneId: "Europe/Kyiv",
    acceptDownloads: false,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-blink-features=AutomationControlled",
      "--no-first-run",
      "--no-default-browser-check",
      "--password-store=basic",
      "--window-size=1440,900",
    ],
    ignoreDefaultArgs: ["--enable-automation"],
  };

  if (fs.existsSync(CHROMIUM_PATH)) {
    options.executablePath = CHROMIUM_PATH;
  } else {
    log(`Chromium не знайдено за шляхом ${CHROMIUM_PATH}, використовую дефолт`);
  }

  const context = await chromium.launchPersistentContext(
    PROFILE_DIR,
    options,
  );
  context.on("close", () => log("контекст браузера закрито"));

  const page = await activePage(context);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", {
      get: () => undefined,
    });
  });
  return context;
}

async function activePage(context) {
  const pages = context.pages().filter((page) => !page.isClosed());
  if (pages.length > 0) return pages[0];
  return context.newPage();
}

function isAuthUrl(url) {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith("linkedin.com")) return false;
    const path = parsed.pathname.toLowerCase();
    return (
      path.startsWith("/login") ||
      path.startsWith("/authwall") ||
      path.startsWith("/checkpoint") ||
      path.startsWith("/signup") ||
      path.startsWith("/uas/login") ||
      path.startsWith("/uas/consumer-email-handoff")
    );
  } catch {
    return false;
  }
}

async function hasSession(context) {
  const cookies = await context.cookies("https://www.linkedin.com");
  return cookies.some(
    (cookie) =>
      cookie.name === "li_at" &&
      typeof cookie.value === "string" &&
      cookie.value.length > 10,
  );
}

async function requireLogin(context) {
  let page = await activePage(context);

  if (!isAuthUrl(page.url())) {
    try {
      await page.goto("https://www.linkedin.com/login", {
        waitUntil: "domcontentloaded",
        timeout: 60000,
      });
    } catch (error) {
      log(`не вдалося відкрити сторінку входу: ${error.message}`);
    }
  }

  await reportRun({
    status: "auth_required",
    message:
      "Потрібно увійти в LinkedIn через noVNC (або пройти перевірку). Відкрий веб-екран worker'а і залогінься.",
    startedAt: new Date(),
  });
  log(
    "очікую ручний вхід у LinkedIn через noVNC (порт 6080 на localhost сервера)...",
  );

  for (;;) {
    await sleep(15000);
    page = await activePage(context);
    if (isAuthUrl(page.url())) continue;
    if (await hasSession(context)) {
      log("вхід у LinkedIn виявлено");
      await sleep(3000);
      return page;
    }
  }
}

async function sleepUntilNextCheck(startedAt) {
  const intervalMs = INTERVAL_MINUTES * 60_000;
  const jitterMs = (Math.random() * 2 - 1) * JITTER_MINUTES * 60_000;
  const target = new Date(startedAt).getTime() + intervalMs + jitterMs;
  const waitMs = Math.max(5 * 60_000, target - Date.now());
  log(`наступна перевірка через ~${Math.round(waitMs / 60_000)} хв`);
  await sleep(waitMs);
}

function extractJobId(href) {
  const match = String(href).match(/\/jobs\/view\/([^/?#]+)/);
  if (!match) return null;
  const numeric = match[1].match(/(\d{6,})$/);
  return numeric ? numeric[1] : null;
}

async function collectJobIds(page) {
  const ids = new Set();

  for (let step = 0; step < 5; step += 1) {
    const hrefs = await page
      .$$eval("a[href*='/jobs/view/']", (anchors) =>
        anchors.map((anchor) => anchor.getAttribute("href") || ""),
      )
      .catch(() => []);

    for (const href of hrefs) {
      const id = extractJobId(href);
      if (id) ids.add(id);
    }

    if (step === 4) break;

    await page
      .evaluate(() => {
        const container = document.querySelector(
          ".jobs-search-results-list, .scaffold-layout__list, [class*='jobs-search-results-list']",
        );
        if (container) container.scrollBy(0, 1400);
        else window.scrollBy(0, 1400);
      })
      .catch(() => {});
    await sleep(randomBetween(1500, 2600));
  }

  return [...ids];
}

async function firstText(page, selectors) {
  for (const selector of selectors) {
    try {
      const locator = page.locator(selector).first();
      if ((await locator.count()) === 0) continue;
      const text = await locator.innerText({ timeout: 3000 });
      if (text && text.trim()) return text.trim();
    } catch {
      // пробуємо наступний селектор
    }
  }
  return "";
}

async function clickSeeMore(page) {
  const selectors = [
    "button.show-more-less-html__button--more",
    "button.show-more-less-html__button",
    "button[aria-label*='See more']",
    "button[aria-label*='Показати більше']",
    "button[aria-label*='Показать больше']",
  ];

  for (const selector of selectors) {
    try {
      const button = page.locator(selector).first();
      if (
        (await button.count()) > 0 &&
        (await button.isVisible({ timeout: 1500 }).catch(() => false))
      ) {
        await button.click({ timeout: 3000 });
        await sleep(800);
        return;
      }
    } catch {
      // кнопки може не бути
    }
  }
}

async function humanScroll(page) {
  try {
    await page.mouse.move(
      randomBetween(400, 1000),
      randomBetween(300, 700),
      { steps: 8 },
    );
    await page.mouse.wheel(0, randomBetween(350, 800));
    await sleep(randomBetween(900, 1800));
  } catch {
    // некритично
  }
}

async function saveDebugDump(page, id) {
  try {
    const html = await page.content();
    await fsp.writeFile(`/tmp/last-failed-job-${id}.html`, html, "utf8");
    await page
      .screenshot({ path: `/tmp/last-failed-job-${id}.png` })
      .catch(() => {});
    log(`збережено /tmp/last-failed-job-${id}.html та .png`);
  } catch (error) {
    log(`не вдалося зберегти debug-дамп: ${error.message}`);
  }
}

async function openJob(page, id) {
  const url = `https://www.linkedin.com/jobs/view/${id}/`;
  let response;
  try {
    response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
  } catch (error) {
    return { ok: false, reason: `navigation failed: ${error.message}` };
  }

  const status = response ? response.status() : 0;
  if (status === 429 || status === 999 || status === 403) {
    return { ok: false, blocked: true, status };
  }

  await sleep(randomBetween(2500, 4500));
  if (isAuthUrl(page.url())) return { authRequired: true };

  await page
    .waitForSelector(
      "#job-details, .jobs-description-content__text, .jobs-description__content, .show-more-less-html__markup, .jobs-box__html-content, article",
      { timeout: 25000 },
    )
    .catch(() => {});

  await clickSeeMore(page);
  await humanScroll(page);

  const title = await firstText(page, [
    "h1",
    ".job-details-jobs-unified-top-card__job-title",
    ".jobs-unified-top-card__job-title",
    ".topcard__title",
  ]);
  const company = await firstText(page, [
    ".job-details-jobs-unified-top-card__company-name",
    ".jobs-unified-top-card__company-name",
    ".job-details-jobs-unified-top-card__company-name a",
    ".jobs-unified-top-card__company-name a",
    ".topcard__org-name-link",
  ]);
  const location = await firstText(page, [
    ".job-details-jobs-unified-top-card__primary-description-container .tvm__text--low-emphasis",
    ".job-details-jobs-unified-top-card__bullet",
    ".jobs-unified-top-card__bullet",
    ".topcard__flavor--bullet",
  ]);
  let description = await firstText(page, [
    "#job-details",
    ".jobs-description-content__text",
    ".jobs-description__content",
    ".show-more-less-html__markup",
    ".jobs-box__html-content",
    "[data-test-id='job-description']",
    "article",
  ]);
  description = cleanJobText(description);

  const cleanTitle = oneLine(title);
  const cleanCompany = oneLine(company);
  const cleanLocation = oneLine(location);

  if (!cleanTitle || description.length < 80) {
    await saveDebugDump(page, id);
    return {
      ok: false,
      reason: `не вдалося витягти заголовок/опис (title="${cleanTitle.slice(0, 60)}", text=${description.length})`,
    };
  }

  return {
    ok: true,
    payload: {
      source: SOURCE,
      externalId: id,
      url,
      title: cleanTitle.slice(0, 300),
      company: cleanCompany.slice(0, 300),
      location: cleanLocation.slice(0, 300),
      jobText: description.slice(0, 60000),
    },
  };
}

async function runSearchCycle(context, page, config, stats) {
  let response;
  try {
    response = await page.goto(config.searchUrl, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
  } catch (error) {
    return {
      status: "error",
      message: `Не вдалося відкрити пошук LinkedIn: ${error.message}`,
    };
  }

  const statusCode = response ? response.status() : 0;
  if (statusCode === 429 || statusCode === 999 || statusCode === 403) {
    return {
      status: "error",
      message: `LinkedIn обмежив запит (HTTP ${statusCode}). Пауза до наступної перевірки.`,
    };
  }

  await sleep(randomBetween(3000, 6000));
  if (isAuthUrl(page.url())) {
    return {
      status: "auth_required",
      message:
        "LinkedIn перенаправив на вхід або перевірку. Відкрий noVNC і увійди.",
    };
  }

  await page
    .waitForSelector("a[href*='/jobs/view/'], li[data-occludable-job-id]", {
      timeout: 45000,
    })
    .catch(() => {});

  const ids = await collectJobIds(page);
  if (ids.length === 0) {
    if (isAuthUrl(page.url())) {
      return {
        status: "auth_required",
        message: "LinkedIn вимагає входу або перевірки.",
      };
    }
    return {
      status: "error",
      message:
        "Не знайдено карток вакансій у пошуку LinkedIn. Можливо, змінилася розмітка або фільтри дають нуль результатів.",
    };
  }

  const seen = new Set(config.seenIds || []);
  const unseen = ids
    .filter((id) => !seen.has(id))
    .slice(0, MAX_JOBS_PER_CHECK);
  stats.found = unseen.length;

  if (unseen.length === 0) {
    return { status: "ok", message: "Нових вакансій не знайдено." };
  }

  log(
    `знайдено ${ids.length} карток, ${unseen.length} нових — починаю аналіз`,
  );

  let parseErrors = 0;

  for (let index = 0; index < unseen.length; index += 1) {
    if (config.recommendedToday + stats.recommended >= config.dailyLimit) {
      return {
        status: "limit_reached",
        message: `Досягнуто денний ліміт рекомендованих (${config.dailyLimit}).`,
      };
    }
    if (
      config.analysesToday + stats.analyzed >=
      config.analysesDailyLimit
    ) {
      return {
        status: "limit_reached",
        message: `Досягнуто денний ліміт аналізів (${config.analysesDailyLimit}).`,
      };
    }

    const id = unseen[index];
    log(`вакансія ${id} (${index + 1}/${unseen.length})`);

    const job = await openJob(page, id);
    if (job.authRequired) {
      return {
        status: "auth_required",
        message:
          "LinkedIn вимагає входу під час перегляду вакансії. Відкрий noVNC і увійди.",
      };
    }
    if (!job.ok) {
      if (job.blocked) {
        return {
          status: "error",
          message: `LinkedIn обмежив перегляд (HTTP ${job.status ?? "?"}). Пауза до наступної перевірки.`,
        };
      }
      parseErrors += 1;
      log(`не вдалося розібрати ${id}: ${job.reason}`);
      if (parseErrors >= 3) {
        return {
          status: "error",
          message:
            "Не вдалося розібрати 3 вакансії підряд. Ймовірно, змінилася розмітка LinkedIn — потрібне оновлення селекторів.",
        };
      }
      await sleep(randomBetween(4000, 8000));
      continue;
    }

    let result;
    try {
      result = await api("/api/internal/auto-search/ingest", {
        method: "POST",
        body: job.payload,
        timeoutMs: 240000,
      });
    } catch (error) {
      return {
        status: "error",
        message: `Застосунок не прийняв вакансію ${id}: ${error.message}`,
      };
    }

    if (result?.status === "disabled") {
      return {
        status: "disabled",
        message: "Автопошук вимкнено під час циклу.",
      };
    }
    if (result?.status === "limit_reached") {
      return {
        status: "limit_reached",
        message: `Досягнуто денний ліміт (${result.reason === "recommended" ? "рекомендованих" : "аналізів"}).`,
      };
    }
    if (result?.status === "analyzed") {
      stats.analyzed += 1;
      if (result.recommended) stats.recommended += 1;
      log(
        `${id}: match ${result.matchMin}–${result.matchMax}%${result.recommended ? " → рекомендовано" : ""}${result.hasCoverLetter ? " + лист" : ""}`,
      );
    } else if (result?.status === "failed") {
      stats.analyzed += 1;
      log(`${id}: аналіз не вдався — ${result.error}`);
    } else if (result?.status === "duplicate") {
      log(`${id}: вже є в базі (${result.leadStatus})`);
    }

    await sleep(randomBetween(JOB_PAUSE_MIN_MS, JOB_PAUSE_MAX_MS));
  }

  return {
    status: "ok",
    message: `Нових: ${unseen.length}, проаналізовано: ${stats.analyzed}, рекомендовано: ${stats.recommended}.`,
  };
}

async function runSession(context) {
  for (;;) {
    let page = await activePage(context);
    let config;

    try {
      config = await api("/api/internal/auto-search/config", {
        timeoutMs: 20000,
      });
    } catch (error) {
      log(`застосунок недоступний (${error.message}); повтор через 60 с`);
      await sleep(60_000);
      continue;
    }

    if (!config.enabled) {
      log("автопошук вимкнено в налаштуваннях; перевірю знову через 10 хв");
      await sleep(10 * 60_000);
      continue;
    }

    if (!config.ready) {
      const message = `Профіль не готовий: ${(config.missing || []).join(", ") || "невідомо"}`;
      log(message);
      await reportRun({
        status: "error",
        message,
        startedAt: new Date(),
      });
      await sleep(30 * 60_000);
      continue;
    }

    if (!(await hasSession(context))) {
      await requireLogin(context);
      continue;
    }

    if (
      config.recommendedToday >= config.dailyLimit ||
      config.analysesToday >= config.analysesDailyLimit
    ) {
      const message = `Денний ліміт досягнуто: рекомендованих ${config.recommendedToday}/${config.dailyLimit}, аналізів ${config.analysesToday}/${config.analysesDailyLimit}.`;
      log(message);
      await reportRun({
        status: "limit_reached",
        message,
        startedAt: new Date(),
      });
      await sleepUntilNextCheck(new Date());
      continue;
    }

    const startedAt = new Date();
    const stats = { found: 0, analyzed: 0, recommended: 0 };
    let outcome;

    try {
      log(
        `запуск пошуку: keywords="${config.keywords}", location="${config.location}", minMatch=${config.minMatch}%`,
      );
      outcome = await runSearchCycle(context, page, config, stats);
    } catch (error) {
      log(`помилка циклу: ${error.stack || error.message}`);
      outcome = {
        status: "error",
        message: `Помилка циклу: ${error.message}`,
      };
    }

    await reportRun({
      status: outcome.status,
      message: outcome.message,
      found: stats.found,
      analyzed: stats.analyzed,
      recommended: stats.recommended,
      startedAt,
    });

    if (outcome.status === "auth_required") {
      await requireLogin(context);
      continue;
    }

    await sleepUntilNextCheck(startedAt);
  }
}

async function main() {
  log(
    `старт worker'а: app=${APP_URL}, профіль=${PROFILE_DIR}, інтервал=${INTERVAL_MINUTES} хв, пауза між вакансіями ${JOB_PAUSE_MIN_MS / 1000}–${JOB_PAUSE_MAX_MS / 1000} с`,
  );

  for (;;) {
    let context;
    try {
      context = await launchBrowser();
      await runSession(context);
    } catch (error) {
      log(`сесія браузера впала: ${error.stack || error.message}`);
      await reportRun({
        status: "error",
        message: `Помилка браузера/worker'а: ${error.message}`,
        startedAt: new Date(),
      });
      await sleep(30_000);
    } finally {
      if (context) await context.close().catch(() => {});
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

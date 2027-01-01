import { createHash } from "node:crypto";
import {
  AUTO_SEARCH_SOURCE_LABELS,
  isWebAutoSearchSource,
  parseEnabledSources,
  type AutoSearchRunStatus,
  type WebAutoSearchSource,
} from "@/lib/auto-search";
import {
  ingestAutoSearchJob,
  type AutoSearchJobInput,
} from "@/lib/auto-search-ingest";
import {
  getAutoSearchOwner,
  recordSearchRun,
  type AutoSearchOwnerProfile,
} from "@/lib/auto-search-server";
import { prisma } from "@/lib/db";
import { getSetupStatus } from "@/lib/setup";
import { splitList } from "@/lib/utils";

const WEB_FETCH_TIMEOUT_MS = 25000;
const MAX_WEB_JOBS_PER_SOURCE_PER_RUN = 8;
const MAX_WEB_ANALYSES_PER_RUN = 15;

const WEB_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const APP_FETCHED_SOURCES = ["djinni", "remotive", "weworkremotely"] as const;
type AppFetchedSource = (typeof APP_FETCHED_SOURCES)[number];

function isAppFetchedSource(value: WebAutoSearchSource): value is AppFetchedSource {
  return (APP_FETCHED_SOURCES as readonly string[]).includes(value);
}

const TRACKING_PARAMS = new Set([
  "gclid",
  "fbclid",
  "trk",
  "trackingid",
  "refid",
  "ref",
  "source",
]);

export type WebRunResult = {
  source: WebAutoSearchSource;
  status: AutoSearchRunStatus | "preview";
  message: string;
  fetched: number;
  found: number;
  analyzed: number;
  recommended: number;
  samples?: string[];
};

export type WebAutoSearchSummary = {
  dryRun: boolean;
  skipped?: string;
  results: WebRunResult[];
};

const globalForWebSearch = globalThis as unknown as {
  __aiclWebSearchRunning?: boolean;
  __aiclWebFeedRunning?: boolean;
};

function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function safeFromCodePoint(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  laquo: "«",
  raquo: "»",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  bull: "•",
  euro: "€",
  copy: "©",
  reg: "®",
  trade: "™",
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? safeFromCodePoint(code)
        : match;
    })
    .replace(/&#(\d+);/g, (match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? safeFromCodePoint(code)
        : match;
    })
    .replace(/&([a-z][a-z0-9]+);/gi, (match, name: string) => {
      return NAMED_ENTITIES[name.toLowerCase()] ?? match;
    });
}

function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return decodeEntities(text)
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const escaped = escapeRegExp(tag);
  const match = new RegExp(
    `<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`,
    "i",
  ).exec(block);
  if (!match) return "";
  const raw = match[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(raw);
  return cdata ? cdata[1] : decodeEntities(raw);
}

type RssItem = {
  title: string;
  link: string;
  descriptionHtml: string;
  guid: string;
  pubDate: string;
};

function parseRssItems(xml: string): RssItem[] {
  const items: RssItem[] = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(xml))) {
    const block = match[1];
    items.push({
      title: htmlToText(extractTag(block, "title")),
      link: extractTag(block, "link").trim(),
      descriptionHtml:
        extractTag(block, "description") ||
        extractTag(block, "content:encoded"),
      guid: extractTag(block, "guid"),
      pubDate: extractTag(block, "pubDate"),
    });
  }
  return items;
}

function canonicalizeUrl(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return null;
  }
}

function stableId(url: string): string {
  return createHash("sha1").update(url).digest("hex").slice(0, 32);
}

async function fetchText(
  source: WebAutoSearchSource,
  url: string,
  accept: string,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        "User-Agent": WEB_USER_AGENT,
        Accept: accept,
        "Accept-Language": "uk-UA,uk;q=0.9,en;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(WEB_FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${AUTO_SEARCH_SOURCE_LABELS[source]}: не вдалося завантажити фід (${reason})`,
    );
  }

  if (!response.ok) {
    const hint =
      response.status === 403 && source === "dou"
        ? " — схоже на Cloudflare-захист"
        : "";
    throw new Error(
      `${AUTO_SEARCH_SOURCE_LABELS[source]}: HTTP ${response.status}${hint}`,
    );
  }

  return response.text();
}

async function fetchDjinniJobs(): Promise<AutoSearchJobInput[]> {
  const xml = await fetchText(
    "djinni",
    "https://djinni.co/jobs/rss/",
    "application/rss+xml,application/xml;q=0.9,*/*;q=0.8",
  );
  const jobs: AutoSearchJobInput[] = [];
  for (const item of parseRssItems(xml)) {
    const url = canonicalizeUrl(item.link);
    const jobText = htmlToText(item.descriptionHtml);
    if (!url || !item.title || jobText.length < 40) continue;
    const numericId = url.match(/\/jobs\/(\d+)(?:-|\/|$)/)?.[1];
    jobs.push({
      source: "djinni",
      externalId: numericId ?? stableId(url),
      url,
      title: item.title.slice(0, 300),
      company: "",
      location: "",
      jobText,
    });
  }
  return jobs;
}

export function parseDouJobs(xml: string): AutoSearchJobInput[] {
  const jobs: AutoSearchJobInput[] = [];
  for (const item of parseRssItems(xml)) {
    const url = canonicalizeUrl(item.link);
    const jobText = htmlToText(item.descriptionHtml);
    if (!url || !item.title || jobText.length < 40) continue;
    const numericId = url.match(/\/vacancies\/(\d+)(?:\/|$)/)?.[1];
    jobs.push({
      source: "dou",
      externalId: numericId ?? stableId(url),
      url,
      title: item.title.slice(0, 300),
      company: "",
      location: "",
      jobText,
    });
  }
  return jobs;
}

type RemotiveJob = {
  id?: string | number;
  url?: string;
  title?: string;
  company_name?: string;
  category?: string;
  candidate_required_location?: string;
  description?: string;
};

async function fetchRemotiveJobs(): Promise<AutoSearchJobInput[]> {
  const raw = await fetchText(
    "remotive",
    "https://remotive.com/api/remote-jobs?limit=100",
    "application/json",
  );
  let data: { jobs?: RemotiveJob[] };
  try {
    data = JSON.parse(raw) as { jobs?: RemotiveJob[] };
  } catch {
    throw new Error("Remotive: невалідна відповідь JSON");
  }

  const jobs: AutoSearchJobInput[] = [];
  for (const item of data.jobs ?? []) {
    const url = canonicalizeUrl(item.url ?? "");
    const title = oneLine(item.title ?? "");
    const jobText = htmlToText(item.description ?? "");
    if (!url || !title || jobText.length < 40) continue;
    const id =
      String(item.id ?? "").replace(/[^A-Za-z0-9_-]/g, "") || stableId(url);
    jobs.push({
      source: "remotive",
      externalId: id,
      url,
      title: title.slice(0, 300),
      company: oneLine(item.company_name ?? "").slice(0, 300),
      location: oneLine(item.candidate_required_location ?? "").slice(0, 300),
      jobText,
    });
  }
  return jobs;
}

async function fetchWeworkRemotelyJobs(): Promise<AutoSearchJobInput[]> {
  const xml = await fetchText(
    "weworkremotely",
    "https://weworkremotely.com/remote-jobs.rss",
    "application/rss+xml,application/xml;q=0.9,*/*;q=0.8",
  );
  const jobs: AutoSearchJobInput[] = [];
  for (const item of parseRssItems(xml)) {
    const url = canonicalizeUrl(item.link);
    const jobText = htmlToText(item.descriptionHtml);
    if (!url || !item.title || jobText.length < 40) continue;

    let company = "";
    let title = item.title;
    const separator = title.indexOf(": ");
    if (separator > 1 && separator < 80) {
      company = title.slice(0, separator).trim();
      title = title.slice(separator + 2).trim();
    }

    jobs.push({
      source: "weworkremotely",
      externalId: stableId(url),
      url,
      title: title.slice(0, 300),
      company: company.slice(0, 300),
      location: "",
      jobText,
    });
  }
  return jobs;
}

const WEB_FETCHERS: Record<
  AppFetchedSource,
  () => Promise<AutoSearchJobInput[]>
> = {
  djinni: fetchDjinniJobs,
  remotive: fetchRemotiveJobs,
  weworkremotely: fetchWeworkRemotelyJobs,
};

const STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "or",
  "the",
  "with",
  "for",
  "from",
  "that",
  "this",
  "are",
  "you",
  "our",
  "your",
  "in",
  "on",
  "of",
  "to",
  "at",
  "by",
  "is",
  "be",
  "as",
  "we",
  "it",
  "will",
  "have",
  "has",
  "can",
  "not",
  "but",
  "all",
  "developer",
  "developers",
  "engineer",
  "engineers",
  "programmer",
  "programmers",
  "specialist",
  "senior",
  "middle",
  "junior",
  "lead",
  "strong",
  "software",
  "remote",
  "office",
  "hybrid",
  "web",
]);

function tokenize(value: string): string[] {
  const matches = value.toLowerCase().match(/[\p{L}\p{N}+#.-]+/gu) ?? [];
  return matches
    .map((token) => token.replace(/[.-]+$/g, ""))
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

type RelevanceTerms = { strong: string[]; weak: string[] };

function buildRelevanceTerms(
  profile: Pick<
    AutoSearchOwnerProfile,
    "coreStack" | "autoSearchKeywords" | "headline"
  >,
): RelevanceTerms {
  const strong = new Set<string>();
  for (const chunk of splitList(profile.coreStack ?? "")) {
    for (const token of tokenize(chunk)) strong.add(token);
  }
  for (const chunk of splitList(profile.autoSearchKeywords ?? "")) {
    for (const token of tokenize(chunk)) strong.add(token);
  }

  const weak = new Set<string>();
  for (const token of tokenize(profile.headline ?? "")) weak.add(token);

  return { strong: [...strong], weak: [...weak] };
}

function termPresent(text: string, term: string): boolean {
  if (/^[a-z0-9]+$/.test(term)) {
    return new RegExp(
      `(^|[^a-z0-9])${escapeRegExp(term)}([^a-z0-9]|$)`,
      "i",
    ).test(text);
  }
  return text.toLowerCase().includes(term);
}

function matchesProfileRelevance(
  job: AutoSearchJobInput,
  terms: RelevanceTerms,
): boolean {
  const title = `${job.title} ${job.company ?? ""}`;
  if (terms.strong.some((term) => termPresent(title, term))) return true;
  if (terms.weak.some((term) => termPresent(title, term))) return true;

  const requiredStrong = Math.min(2, terms.strong.length);
  if (requiredStrong > 0) {
    const inBody = terms.strong.filter((term) =>
      termPresent(job.jobText, term),
    ).length;
    if (inBody >= requiredStrong) return true;
  }

  if (terms.strong.length === 0) {
    const requiredWeak = Math.min(2, terms.weak.length);
    if (requiredWeak > 0) {
      const inBody = terms.weak.filter((term) =>
        termPresent(job.jobText, term),
      ).length;
      if (inBody >= requiredWeak) return true;
    }
  }

  return false;
}

const REMOTE_OK_RE =
  /(worldwide|anywhere|global|international|europe|emea|ukraine|ukrainian|european union|\beu\b|remote)/i;
const REMOTE_BLOCKED_RE =
  /\b(usa|u\.s\.|united states|canada|north america|latin america|latam|asia|australia|africa|india|brazil|mexico)\b/i;

function isRemoteLocationRelevant(location: string): boolean {
  const value = location.trim();
  if (!value) return true;
  if (REMOTE_OK_RE.test(value)) return true;
  return !REMOTE_BLOCKED_RE.test(value);
}

/**
 * Один цикл веб-джерел (Djinni, DOU, Remotive, We Work Remotely).
 * Викликається планувальником усередині застосунку щогодини.
 */
export async function runWebAutoSearch(
  options: { dryRun?: boolean } = {},
): Promise<WebAutoSearchSummary> {
  const dryRun = options.dryRun === true;
  if (globalForWebSearch.__aiclWebSearchRunning) {
    return { dryRun, skipped: "already_running", results: [] };
  }
  globalForWebSearch.__aiclWebSearchRunning = true;
  const results: WebRunResult[] = [];

  try {
    let profile: AutoSearchOwnerProfile;
    try {
      profile = await getAutoSearchOwner();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[auto-search-web] owner error", error);
      return { dryRun, skipped: `owner: ${message}`, results };
    }

    if (!profile.autoSearchEnabled) {
      return { dryRun, skipped: "disabled", results };
    }

    // DOU тягне браузерний воркер (Cloudflare) і надсилає RSS у /web-feed.
    const enabledSources = parseEnabledSources(profile.autoSearchSources)
      .filter(isWebAutoSearchSource)
      .filter(isAppFetchedSource);
    if (enabledSources.length === 0) {
      return { dryRun, skipped: "no_app_web_sources", results };
    }

    if (!dryRun) {
      const setup = getSetupStatus(profile);
      if (!setup.ready) {
        const message = `Профіль не готовий: ${setup.missing.map((item) => item.label).join(", ")}`;
        for (const source of enabledSources) {
          await recordSearchRun({
            profileId: profile.id,
            source,
            status: "error",
            message,
            startedAt: new Date(),
          });
          results.push({
            source,
            status: "error",
            message,
            fetched: 0,
            found: 0,
            analyzed: 0,
            recommended: 0,
          });
        }
        return { dryRun, results };
      }
    }

    const relevanceTerms = buildRelevanceTerms(profile);
    let totalAnalyzed = 0;

    for (const source of enabledSources) {
      if (totalAnalyzed >= MAX_WEB_ANALYSES_PER_RUN) break;
      const startedAt = new Date();
      let fetched = 0;
      let found = 0;
      let analyzed = 0;
      let recommended = 0;
      let status: AutoSearchRunStatus = "ok";
      let message = "";
      let samples: string[] = [];

      try {
        const jobs = await WEB_FETCHERS[source]();
        fetched = jobs.length;

        const seenRows = await prisma.jobLead.findMany({
          where: { profileId: profile.id, source },
          select: { externalId: true },
        });
        const seen = new Set(seenRows.map((row) => row.externalId));

        const relevant = jobs.filter((job) => {
          if (seen.has(job.externalId)) return false;
          if (
            source === "remotive" &&
            !isRemoteLocationRelevant(job.location ?? "")
          ) {
            return false;
          }
          return matchesProfileRelevance(job, relevanceTerms);
        });

        found = relevant.length;
        samples = relevant
          .slice(0, 3)
          .map((job) => `${job.title} — ${job.company || "—"}`);

        if (dryRun) {
          results.push({
            source,
            status: "preview",
            message: "dry-run",
            fetched,
            found,
            analyzed: 0,
            recommended: 0,
            samples,
          });
          continue;
        }

        const batch = relevant.slice(0, MAX_WEB_JOBS_PER_SOURCE_PER_RUN);
        for (const job of batch) {
          if (totalAnalyzed >= MAX_WEB_ANALYSES_PER_RUN) break;
          const result = await ingestAutoSearchJob(profile, job);
          if (result.status === "analyzed") {
            analyzed += 1;
            totalAnalyzed += 1;
            if (result.recommended) recommended += 1;
          } else if (result.status === "failed") {
            analyzed += 1;
            totalAnalyzed += 1;
          } else if (result.status === "limit_reached") {
            status = "limit_reached";
            message =
              result.reason === "recommended"
                ? "Досягнуто денний ліміт рекомендованих."
                : "Досягнуто денний ліміт аналізів.";
            break;
          } else if (result.status === "disabled") {
            status = "disabled";
            message = "Автопошук вимкнено під час циклу.";
            break;
          } else if (result.status === "not_ready") {
            status = "error";
            message = result.error;
            break;
          }
        }

        const stats = `Знайдено нових релевантних: ${found}, проаналізовано: ${analyzed}, рекомендовано: ${recommended}.`;
        message = status === "ok" ? stats : `${message} ${stats}`;
      } catch (error) {
        status = "error";
        message = error instanceof Error ? error.message : String(error);
        console.error(`[auto-search-web] ${source} failed`, error);
      }

      try {
        await recordSearchRun({
          profileId: profile.id,
          source,
          status,
          message,
          found,
          analyzed,
          recommended,
          startedAt,
        });
      } catch (error) {
        console.error("[auto-search-web] failed to record run", error);
      }

      results.push({
        source,
        status,
        message,
        fetched,
        found,
        analyzed,
        recommended,
      });

      if (status === "limit_reached" || status === "disabled") break;
    }

    return { dryRun, results };
  } finally {
    globalForWebSearch.__aiclWebSearchRunning = false;
  }
}

/**
 * Обробка RSS, який браузерний воркер витяг для DOU (Cloudflare не пускає
 * звичайний HTTP-клієнт). Дублює базові кроки runWebAutoSearch для одного джерела.
 */
export async function runWebFeedForSource(
  source: WebAutoSearchSource,
  xml: string,
): Promise<WebAutoSearchSummary> {
  if (globalForWebSearch.__aiclWebFeedRunning) {
    return { dryRun: false, skipped: "already_running", results: [] };
  }
  if (source !== "dou") {
    throw new Error("Browser-feed підтримує лише DOU");
  }
  globalForWebSearch.__aiclWebFeedRunning = true;

  try {
    let profile: AutoSearchOwnerProfile;
    try {
      profile = await getAutoSearchOwner();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[auto-search-web] owner error", error);
      return { dryRun: false, skipped: `owner: ${message}`, results: [] };
    }

    if (!profile.autoSearchEnabled) {
      return { dryRun: false, skipped: "disabled", results: [] };
    }

    const enabledSources = parseEnabledSources(profile.autoSearchSources);
    if (!enabledSources.includes(source)) {
      return { dryRun: false, skipped: "source_disabled", results: [] };
    }

    const setup = getSetupStatus(profile);
    if (!setup.ready) {
      const message = `Профіль не готовий: ${setup.missing.map((item) => item.label).join(", ")}`;
      await recordSearchRun({
        profileId: profile.id,
        source,
        status: "error",
        message,
        startedAt: new Date(),
      });
      return {
        dryRun: false,
        results: [
          {
            source,
            status: "error",
            message,
            fetched: 0,
            found: 0,
            analyzed: 0,
            recommended: 0,
          },
        ],
      };
    }

    const startedAt = new Date();
    const jobs = parseDouJobs(xml);
    const fetched = jobs.length;
    let found = 0;
    let analyzed = 0;
    let recommended = 0;
    let status: AutoSearchRunStatus = "ok";
    let message = "";

    try {
      const seenRows = await prisma.jobLead.findMany({
        where: { profileId: profile.id, source },
        select: { externalId: true },
      });
      const seen = new Set(seenRows.map((row) => row.externalId));
      const relevanceTerms = buildRelevanceTerms(profile);
      const relevant = jobs.filter(
        (job) =>
          !seen.has(job.externalId) &&
          matchesProfileRelevance(job, relevanceTerms),
      );
      found = relevant.length;

      for (const job of relevant.slice(0, MAX_WEB_JOBS_PER_SOURCE_PER_RUN)) {
        const result = await ingestAutoSearchJob(profile, job);
        if (result.status === "analyzed") {
          analyzed += 1;
          if (result.recommended) recommended += 1;
        } else if (result.status === "failed") {
          analyzed += 1;
        } else if (result.status === "limit_reached") {
          status = "limit_reached";
          message =
            result.reason === "recommended"
              ? "Досягнуто денний ліміт рекомендованих."
              : "Досягнуто денний ліміт аналізів.";
          break;
        } else if (result.status === "disabled") {
          status = "disabled";
          message = "Автопошук вимкнено під час циклу.";
          break;
        } else if (result.status === "not_ready") {
          status = "error";
          message = result.error;
          break;
        }
      }

      const stats = `Знайдено нових релевантних: ${found}, проаналізовано: ${analyzed}, рекомендовано: ${recommended}.`;
      message = status === "ok" ? stats : `${message} ${stats}`;
    } catch (error) {
      status = "error";
      message = error instanceof Error ? error.message : String(error);
      console.error("[auto-search-web] dou feed failed", error);
    }

    try {
      await recordSearchRun({
        profileId: profile.id,
        source,
        status,
        message,
        found,
        analyzed,
        recommended,
        startedAt,
      });
    } catch (error) {
      console.error("[auto-search-web] failed to record run", error);
    }

    return {
      dryRun: false,
      results: [
        {
          source,
          status,
          message,
          fetched,
          found,
          analyzed,
          recommended,
        },
      ],
    };
  } finally {
    globalForWebSearch.__aiclWebFeedRunning = false;
  }
}

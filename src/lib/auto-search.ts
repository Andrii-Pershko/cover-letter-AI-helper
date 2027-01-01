import { splitList } from "@/lib/utils";

export const AUTO_SEARCH_SOURCE = "linkedin";

export const AUTO_SEARCH_SOURCES = [
  "linkedin",
  "djinni",
  "dou",
  "remotive",
  "weworkremotely",
] as const;

export type AutoSearchSource = (typeof AUTO_SEARCH_SOURCES)[number];

/** Джерела, які застосунок тягне сам через RSS/API (без браузера). */
export const WEB_AUTO_SEARCH_SOURCES = [
  "djinni",
  "dou",
  "remotive",
  "weworkremotely",
] as const;

export type WebAutoSearchSource = (typeof WEB_AUTO_SEARCH_SOURCES)[number];

export const AUTO_SEARCH_SOURCE_LABELS: Record<AutoSearchSource, string> = {
  linkedin: "LinkedIn",
  djinni: "Djinni",
  dou: "DOU",
  remotive: "Remotive",
  weworkremotely: "We Work Remotely",
};

export const AUTO_SEARCH_DEFAULT_SOURCES = [
  "linkedin",
  "djinni",
  "dou",
] as const satisfies readonly AutoSearchSource[];

export const AUTO_SEARCH_SOURCE_HOSTS: Record<AutoSearchSource, string[]> = {
  linkedin: ["linkedin.com"],
  djinni: ["djinni.co"],
  dou: ["dou.ua"],
  remotive: ["remotive.com"],
  weworkremotely: ["weworkremotely.com"],
};

export function isAutoSearchSource(value: string): value is AutoSearchSource {
  return (AUTO_SEARCH_SOURCES as readonly string[]).includes(value);
}

export function isWebAutoSearchSource(
  value: string,
): value is WebAutoSearchSource {
  return (WEB_AUTO_SEARCH_SOURCES as readonly string[]).includes(value);
}

/** Розбір збереженого списку джерел. Повертає лише відомі джерела у сталому порядку. */
export function parseEnabledSources(
  raw: string | null | undefined,
): AutoSearchSource[] {
  const selected = new Set(
    (raw ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(isAutoSearchSource),
  );
  return AUTO_SEARCH_SOURCES.filter((source) => selected.has(source));
}

export function serializeEnabledSources(sources: Iterable<string>): string {
  const selected = new Set([...sources].filter(isAutoSearchSource));
  return AUTO_SEARCH_SOURCES.filter((source) => selected.has(source)).join(",");
}

export function isUrlAllowedForSource(
  source: AutoSearchSource,
  url: string,
): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return AUTO_SEARCH_SOURCE_HOSTS[source].some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    );
  } catch {
    return false;
  }
}

export const DEFAULT_AUTO_SEARCH_MIN_MATCH = 60;
export const DEFAULT_AUTO_SEARCH_DAILY_LIMIT = 20;
export const DEFAULT_AUTO_SEARCH_DAILY_ANALYSES_LIMIT = 60;

export const AUTO_SEARCH_MIN_MATCH_MIN = 1;
export const AUTO_SEARCH_MIN_MATCH_MAX = 100;
export const AUTO_SEARCH_DAILY_LIMIT_MIN = 1;
export const AUTO_SEARCH_DAILY_LIMIT_MAX = 100;
export const AUTO_SEARCH_DAILY_ANALYSES_MIN = 1;
export const AUTO_SEARCH_DAILY_ANALYSES_MAX = 200;

export const AUTO_SEARCH_KEYWORDS_MAX_LENGTH = 500;
export const AUTO_SEARCH_LOCATION_MAX_LENGTH = 200;

export const AUTO_SEARCH_RUN_STATUSES = [
  "ok",
  "error",
  "auth_required",
  "limit_reached",
  "disabled",
] as const;

export type AutoSearchRunStatus = (typeof AUTO_SEARCH_RUN_STATUSES)[number];

type SearchProfile = {
  autoSearchKeywords: string;
  autoSearchLocation: string;
  headline: string;
  targetLevel: string;
  coreStack: string;
  location: string;
  workFormat: string;
};

const LOCATION_ALIASES: Record<string, string> = {
  "Україна": "Ukraine",
  "Київ": "Kyiv, Ukraine",
  "Львів": "Lviv, Ukraine",
  "Одеса": "Odesa, Ukraine",
  "Харків": "Kharkiv, Ukraine",
  "Warsaw": "Warsaw, Poland",
  "Kraków": "Krakow, Poland",
  "Krakow": "Krakow, Poland",
  "Poland": "Poland",
  "Україна / Warsaw": "Ukraine",
  "EU": "European Union",
  "Remote": "",
};

export function deriveSearchKeywords(profile: SearchProfile): string {
  const explicit = profile.autoSearchKeywords.trim();
  if (explicit) return explicit;

  const headline = profile.headline.trim();
  const stack = splitList(profile.coreStack).slice(0, 2);
  const parts = [headline, ...stack].filter(Boolean);
  if (parts.length > 0) return parts.join(" ");

  return profile.targetLevel.trim() || "developer";
}

export function deriveSearchLocation(profile: SearchProfile): string {
  const explicit = profile.autoSearchLocation.trim();
  if (explicit) return explicit;

  const raw = profile.location.trim();
  if (!raw) return "";
  return LOCATION_ALIASES[raw] ?? raw;
}

function workTypeFilters(workFormat: string): string[] {
  const normalized = workFormat.toLowerCase();
  const types: string[] = [];
  if (normalized.includes("remote") || normalized.includes("віддал")) {
    types.push("2");
  }
  if (normalized.includes("hybrid") || normalized.includes("гібрид")) {
    types.push("3");
  }
  if (normalized.includes("office") || normalized.includes("офіс")) {
    types.push("1");
  }
  return types;
}

export function buildLinkedinSearchUrl(profile: SearchProfile): string {
  const params = new URLSearchParams();
  params.set("keywords", deriveSearchKeywords(profile));

  const location = deriveSearchLocation(profile);
  if (location) params.set("location", location);

  params.set("f_TPR", "r604800");
  params.set("sortBy", "DD");

  const workTypes = workTypeFilters(profile.workFormat);
  if (workTypes.length > 0) params.set("f_WT", workTypes.join(","));

  return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
}

function parseIntInRange(
  raw: string,
  label: string,
  min: number,
  max: number,
): number | { error: string } {
  const value = Number(raw.trim());
  if (!Number.isInteger(value)) {
    return { error: `${label} має бути цілим числом` };
  }
  if (value < min || value > max) {
    return { error: `${label} — від ${min} до ${max}` };
  }
  return value;
}

export function parseAutoSearchMinMatch(
  raw: string,
): number | { error: string } {
  return parseIntInRange(
    raw,
    "Мінімальний match",
    AUTO_SEARCH_MIN_MATCH_MIN,
    AUTO_SEARCH_MIN_MATCH_MAX,
  );
}

export function parseAutoSearchDailyLimit(
  raw: string,
): number | { error: string } {
  return parseIntInRange(
    raw,
    "Денний ліміт вакансій",
    AUTO_SEARCH_DAILY_LIMIT_MIN,
    AUTO_SEARCH_DAILY_LIMIT_MAX,
  );
}

export function parseAutoSearchDailyAnalysesLimit(
  raw: string,
): number | { error: string } {
  return parseIntInRange(
    raw,
    "Денний ліміт аналізів",
    AUTO_SEARCH_DAILY_ANALYSES_MIN,
    AUTO_SEARCH_DAILY_ANALYSES_MAX,
  );
}

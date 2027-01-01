import { createHash, timingSafeEqual } from "node:crypto";
import type {
  ExampleCoverLetter,
  Profile,
  Project,
  SearchRun,
} from "@/generated/prisma/client";
import {
  AUTO_SEARCH_SOURCE,
  buildLinkedinSearchUrl,
  deriveSearchKeywords,
  deriveSearchLocation,
  parseEnabledSources,
  type AutoSearchRunStatus,
  type AutoSearchSource,
} from "@/lib/auto-search";
import { prisma } from "@/lib/db";
import { getSetupStatus } from "@/lib/setup";
import { startOfKyivDay } from "@/lib/time";

export type AutoSearchOwnerProfile = Profile & {
  projects: Project[];
  exampleLetters: ExampleCoverLetter[];
};

const ownerInclude = {
  projects: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
  exampleLetters: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
} satisfies Parameters<typeof prisma.profile.findUnique>[0]["include"];

export class AutoSearchOwnerError extends Error {}

/**
 * Власник автопошуку: AUTO_SEARCH_OWNER_EMAIL, інакше — перший зареєстрований
 * користувач із профілем. Потрібно, бо worker ходить у застосунок без сесії.
 */
export async function getAutoSearchOwner(): Promise<AutoSearchOwnerProfile> {
  const email = process.env.AUTO_SEARCH_OWNER_EMAIL?.trim().toLowerCase();

  if (email) {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { profile: { include: ownerInclude } },
    });
    if (!user?.profile) {
      throw new AutoSearchOwnerError(
        "Користувача з AUTO_SEARCH_OWNER_EMAIL не знайдено або профіль порожній",
      );
    }
    return user.profile;
  }

  const user = await prisma.user.findFirst({
    where: { profile: { isNot: null } },
    orderBy: { createdAt: "asc" },
    include: { profile: { include: ownerInclude } },
  });
  if (!user?.profile) {
    throw new AutoSearchOwnerError(
      "Немає користувача з профілем для автопошуку",
    );
  }
  return user.profile;
}

export async function getAutoSearchQuota(
  profileId: string,
  now: Date = new Date(),
) {
  const dayStart = startOfKyivDay(now);
  const [recommendedToday, analysesToday, lastRun] = await Promise.all([
    prisma.jobLead.count({
      where: {
        profileId,
        status: "recommended",
        analyzedAt: { gte: dayStart },
      },
    }),
    prisma.jobLead.count({
      where: { profileId, analyzedAt: { gte: dayStart } },
    }),
    prisma.searchRun.findFirst({
      where: { profileId },
      orderBy: { startedAt: "desc" },
    }),
  ]);

  return { recommendedToday, analysesToday, lastRun };
}

export type AutoSearchWorkerConfig = {
  source: string;
  enabled: boolean;
  sources: AutoSearchSource[];
  ready: boolean;
  missing: string[];
  searchUrl: string;
  keywords: string;
  location: string;
  minMatch: number;
  dailyLimit: number;
  analysesDailyLimit: number;
  recommendedToday: number;
  analysesToday: number;
  seenIds: string[];
  lastRun: {
    status: string;
    finishedAt: string;
    message: string | null;
  } | null;
};

export async function getAutoSearchWorkerConfig(
  profile: AutoSearchOwnerProfile,
): Promise<AutoSearchWorkerConfig> {
  const [quota, seen] = await Promise.all([
    getAutoSearchQuota(profile.id),
    prisma.jobLead.findMany({
      where: { profileId: profile.id, source: AUTO_SEARCH_SOURCE },
      orderBy: { createdAt: "desc" },
      take: 2000,
      select: { externalId: true },
    }),
  ]);
  const setup = getSetupStatus(profile);

  return {
    source: AUTO_SEARCH_SOURCE,
    enabled: profile.autoSearchEnabled,
    sources: parseEnabledSources(profile.autoSearchSources),
    ready: setup.ready,
    missing: setup.missing.map((item) => item.label),
    searchUrl: buildLinkedinSearchUrl(profile),
    keywords: deriveSearchKeywords(profile),
    location: deriveSearchLocation(profile),
    minMatch: profile.autoSearchMinMatch,
    dailyLimit: profile.autoSearchDailyLimit,
    analysesDailyLimit: profile.autoSearchDailyAnalysesLimit,
    recommendedToday: quota.recommendedToday,
    analysesToday: quota.analysesToday,
    seenIds: seen.map((row) => row.externalId),
    lastRun: quota.lastRun
      ? {
          status: quota.lastRun.status,
          finishedAt: quota.lastRun.finishedAt.toISOString(),
          message: quota.lastRun.message,
        }
      : null,
  };
}

export type RecordSearchRunInput = {
  profileId: string;
  source: AutoSearchSource;
  status: AutoSearchRunStatus;
  message?: string | null;
  found?: number;
  analyzed?: number;
  recommended?: number;
  startedAt: Date;
  finishedAt?: Date;
};

export async function recordSearchRun(input: RecordSearchRunInput) {
  const finishedAt = input.finishedAt ?? new Date();
  return prisma.$transaction(async (tx) => {
    const row = await tx.searchRun.create({
      data: {
        profileId: input.profileId,
        source: input.source,
        status: input.status,
        message: input.message || null,
        found: input.found ?? 0,
        analyzed: input.analyzed ?? 0,
        recommended: input.recommended ?? 0,
        startedAt: input.startedAt,
        finishedAt,
      },
    });
    await tx.profile.update({
      where: { id: input.profileId },
      data: {
        autoSearchLastRunAt: finishedAt,
        autoSearchLastStatus: input.status,
      },
    });
    return row;
  });
}

export function isSearchWorkerStale(
  profile: { autoSearchEnabled: boolean },
  lastRun: Pick<SearchRun, "status" | "finishedAt"> | null,
  now: Date = new Date(),
): boolean {
  if (!profile.autoSearchEnabled || !lastRun) return false;
  if (lastRun.status === "auth_required") return false;
  return now.getTime() - lastRun.finishedAt.getTime() > 2 * 60 * 60 * 1000;
}

export function isAuthorizedInternalRequest(request: Request): boolean {
  const expected = process.env.INTERNAL_API_TOKEN?.trim();
  if (!expected || expected.length < 16 || expected.startsWith("change-me")) {
    return false;
  }

  const header = request.headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return false;

  const given = match[1].trim();
  const expectedDigest = createHash("sha256").update(expected).digest();
  const givenDigest = createHash("sha256").update(given).digest();
  return timingSafeEqual(expectedDigest, givenDigest);
}

import { runAnalysis } from "@/lib/ai/analyze";
import {
  parseEnabledSources,
  type AutoSearchSource,
} from "@/lib/auto-search";
import {
  getAutoSearchQuota,
  type AutoSearchOwnerProfile,
} from "@/lib/auto-search-server";
import { prisma } from "@/lib/db";
import { getSetupStatus } from "@/lib/setup";

export const AUTO_SEARCH_MIN_JOB_TEXT_LENGTH = 120;
export const AUTO_SEARCH_MAX_JOB_TEXT_LENGTH = 60000;

export type AutoSearchJobInput = {
  source: AutoSearchSource;
  externalId: string;
  url: string;
  title: string;
  company?: string;
  location?: string;
  jobText: string;
};

export type AutoSearchIngestResult =
  | {
      status: "duplicate";
      leadId: string;
      leadStatus: string;
      recommended: boolean;
      matchAvg: number | null;
      analysisId: string | null;
    }
  | { status: "disabled" }
  | { status: "not_ready"; error: string }
  | { status: "failed"; error: string; leadId: string | null }
  | {
      status: "limit_reached";
      reason: "recommended" | "analyses";
      recommendedToday?: number;
      dailyLimit?: number;
      analysesToday?: number;
      analysesDailyLimit?: number;
    }
  | {
      status: "analyzed";
      leadId: string;
      analysisId: string;
      recommended: boolean;
      matchMin: number;
      matchMax: number;
      matchAvg: number;
      hasCoverLetter: boolean;
    };

function leadBaseData(job: AutoSearchJobInput, jobText: string) {
  return {
    source: job.source,
    externalId: job.externalId,
    title: job.title.slice(0, 300),
    company: (job.company ?? "").slice(0, 300),
    location: (job.location ?? "").slice(0, 300),
    jobText: jobText.slice(0, AUTO_SEARCH_MAX_JOB_TEXT_LENGTH),
  };
}

/**
 * Спільна обробка однієї знайденої вакансії для всіх джерел:
 * дедуплікація, перевірка лімітів, AI-аналіз (match + лист), збереження JobLead.
 */
export async function ingestAutoSearchJob(
  profile: AutoSearchOwnerProfile,
  job: AutoSearchJobInput,
): Promise<AutoSearchIngestResult> {
  const existing = await prisma.jobLead.findUnique({
    where: {
      profileId_source_externalId: {
        profileId: profile.id,
        source: job.source,
        externalId: job.externalId,
      },
    },
  });
  if (existing) {
    return {
      status: "duplicate",
      leadId: existing.id,
      leadStatus: existing.status,
      recommended: existing.status === "recommended",
      matchAvg: existing.matchAvg,
      analysisId: existing.analysisId,
    };
  }

  if (
    !profile.autoSearchEnabled ||
    !parseEnabledSources(profile.autoSearchSources).includes(job.source)
  ) {
    return { status: "disabled" };
  }

  const setup = getSetupStatus(profile);
  if (!setup.ready) {
    return {
      status: "not_ready",
      error: `Профіль не готовий: ${setup.missing.map((item) => item.label).join(", ")}`,
    };
  }

  const jobText = job.jobText
    .trim()
    .slice(0, AUTO_SEARCH_MAX_JOB_TEXT_LENGTH);
  if (jobText.length < AUTO_SEARCH_MIN_JOB_TEXT_LENGTH) {
    const lead = await prisma.jobLead
      .create({
        data: {
          profileId: profile.id,
          ...leadBaseData(job, jobText),
          url: job.url,
          status: "failed",
          error: "Опис вакансії замалий для аналізу",
        },
      })
      .catch(() => null);
    return {
      status: "failed",
      error: "Опис вакансії замалий для аналізу",
      leadId: lead?.id ?? null,
    };
  }

  const quota = await getAutoSearchQuota(profile.id);
  if (quota.recommendedToday >= profile.autoSearchDailyLimit) {
    return {
      status: "limit_reached",
      reason: "recommended",
      recommendedToday: quota.recommendedToday,
      dailyLimit: profile.autoSearchDailyLimit,
    };
  }
  if (quota.analysesToday >= profile.autoSearchDailyAnalysesLimit) {
    return {
      status: "limit_reached",
      reason: "analyses",
      analysesToday: quota.analysesToday,
      analysesDailyLimit: profile.autoSearchDailyAnalysesLimit,
    };
  }

  try {
    const analysis = await runAnalysis(profile, jobText, {
      source: "auto",
      jobUrl: job.url,
      coverLetterThreshold: profile.autoSearchMinMatch,
    });
    const matchAvg = Math.round((analysis.matchMin + analysis.matchMax) / 2);
    const recommended = matchAvg >= profile.autoSearchMinMatch;

    const lead = await prisma.jobLead.create({
      data: {
        profileId: profile.id,
        ...leadBaseData(job, jobText),
        url: job.url,
        company: job.company || analysis.companyName || "",
        status: recommended ? "recommended" : "skipped",
        matchAvg,
        analysisId: analysis.id,
        analyzedAt: new Date(),
      },
    });

    return {
      status: "analyzed",
      leadId: lead.id,
      analysisId: analysis.id,
      recommended,
      matchMin: analysis.matchMin,
      matchMax: analysis.matchMax,
      matchAvg,
      hasCoverLetter: Boolean(analysis.coverLetter),
    };
  } catch (error) {
    console.error("[auto-search] analysis failed", error);
    const message =
      error instanceof Error
        ? error.message
        : "Не вдалося проаналізувати вакансію";
    const lead = await prisma.jobLead
      .create({
        data: {
          profileId: profile.id,
          ...leadBaseData(job, jobText),
          url: job.url,
          status: "failed",
          error: message.slice(0, 4000),
        },
      })
      .catch((createError: unknown) => {
        console.error("[auto-search] failed to store failed lead", createError);
        return null;
      });
    return { status: "failed", error: message, leadId: lead?.id ?? null };
  }
}

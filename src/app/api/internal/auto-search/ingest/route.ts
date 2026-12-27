import { NextResponse } from "next/server";
import { z } from "zod";
import { runAnalysis } from "@/lib/ai/analyze";
import { AUTO_SEARCH_SOURCE } from "@/lib/auto-search";
import {
  getAutoSearchOwner,
  getAutoSearchQuota,
  isAuthorizedInternalRequest,
} from "@/lib/auto-search-server";
import { prisma } from "@/lib/db";
import { getSetupStatus } from "@/lib/setup";
import { normalizeJobUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const MIN_JOB_TEXT_LENGTH = 120;
const MAX_JOB_TEXT_LENGTH = 60000;

const ingestSchema = z.object({
  source: z.literal(AUTO_SEARCH_SOURCE).default(AUTO_SEARCH_SOURCE),
  externalId: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9_-]+$/, "Невалідний externalId"),
  url: z.string().trim().min(1).max(2000),
  title: z.string().trim().min(1).max(300),
  company: z.string().trim().max(300).optional().default(""),
  location: z.string().trim().max(300).optional().default(""),
  jobText: z.string().trim().min(1).max(MAX_JOB_TEXT_LENGTH),
});

function leadBaseData(job: {
  externalId: string;
  title: string;
  company: string;
  location: string;
  jobText: string;
}) {
  return {
    source: AUTO_SEARCH_SOURCE,
    externalId: job.externalId,
    title: job.title,
    company: job.company,
    location: job.location,
    jobText: job.jobText.slice(0, MAX_JOB_TEXT_LENGTH),
  };
}

function isLinkedinUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname === "linkedin.com" || hostname.endsWith(".linkedin.com");
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!isAuthorizedInternalRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "Невалідний JSON" }, { status: 400 });
  }

  const parsed = ingestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Невалідні дані вакансії",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  const job = parsed.data;
  const jobUrl = normalizeJobUrl(job.url);
  if (!jobUrl || !isLinkedinUrl(jobUrl)) {
    return NextResponse.json(
      { error: "Очікується коректне посилання LinkedIn" },
      { status: 400 },
    );
  }

  let profile;
  try {
    profile = await getAutoSearchOwner();
  } catch (error) {
    console.error("[auto-search] ingest owner failed", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Не вдалося визначити профіль",
      },
      { status: 503 },
    );
  }

  const existing = await prisma.jobLead.findUnique({
    where: {
      profileId_source_externalId: {
        profileId: profile.id,
        source: AUTO_SEARCH_SOURCE,
        externalId: job.externalId,
      },
    },
  });
  if (existing) {
    return NextResponse.json({
      status: "duplicate",
      leadId: existing.id,
      leadStatus: existing.status,
      recommended: existing.status === "recommended",
      matchAvg: existing.matchAvg,
      analysisId: existing.analysisId,
    });
  }

  if (!profile.autoSearchEnabled) {
    return NextResponse.json({ status: "disabled" });
  }

  const setup = getSetupStatus(profile);
  if (!setup.ready) {
    return NextResponse.json(
      {
        status: "not_ready",
        error: `Профіль не готовий: ${setup.missing.map((item) => item.label).join(", ")}`,
      },
      { status: 409 },
    );
  }

  const jobText = job.jobText.slice(0, MAX_JOB_TEXT_LENGTH);
  if (jobText.length < MIN_JOB_TEXT_LENGTH) {
    const lead = await prisma.jobLead
      .create({
        data: {
          profileId: profile.id,
          ...leadBaseData({ ...job, jobText }),
          url: jobUrl,
          status: "failed",
          error: "Опис вакансії замалий для аналізу",
        },
      })
      .catch(() => null);
    return NextResponse.json({
      status: "failed",
      error: "Опис вакансії замалий для аналізу",
      leadId: lead?.id ?? null,
    });
  }

  const quota = await getAutoSearchQuota(profile.id);
  if (quota.recommendedToday >= profile.autoSearchDailyLimit) {
    return NextResponse.json({
      status: "limit_reached",
      reason: "recommended",
      recommendedToday: quota.recommendedToday,
      dailyLimit: profile.autoSearchDailyLimit,
    });
  }
  if (quota.analysesToday >= profile.autoSearchDailyAnalysesLimit) {
    return NextResponse.json({
      status: "limit_reached",
      reason: "analyses",
      analysesToday: quota.analysesToday,
      analysesDailyLimit: profile.autoSearchDailyAnalysesLimit,
    });
  }

  try {
    const analysis = await runAnalysis(profile, jobText, {
      source: "auto",
      jobUrl,
      coverLetterThreshold: profile.autoSearchMinMatch,
    });
    const matchAvg = Math.round((analysis.matchMin + analysis.matchMax) / 2);
    const recommended = matchAvg >= profile.autoSearchMinMatch;

    const lead = await prisma.jobLead.create({
      data: {
        profileId: profile.id,
        ...leadBaseData({ ...job, jobText }),
        url: jobUrl,
        company: job.company || analysis.companyName || "",
        status: recommended ? "recommended" : "skipped",
        matchAvg,
        analysisId: analysis.id,
        analyzedAt: new Date(),
      },
    });

    return NextResponse.json({
      status: "analyzed",
      leadId: lead.id,
      analysisId: analysis.id,
      recommended,
      matchMin: analysis.matchMin,
      matchMax: analysis.matchMax,
      matchAvg,
      hasCoverLetter: Boolean(analysis.coverLetter),
    });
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
          ...leadBaseData({ ...job, jobText }),
          url: jobUrl,
          status: "failed",
          error: message.slice(0, 4000),
        },
      })
      .catch((createError: unknown) => {
        console.error("[auto-search] failed to store failed lead", createError);
        return null;
      });
    return NextResponse.json({
      status: "failed",
      error: message,
      leadId: lead?.id ?? null,
    });
  }
}

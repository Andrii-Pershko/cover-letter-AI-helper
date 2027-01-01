import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AUTO_SEARCH_MAX_JOB_TEXT_LENGTH,
  ingestAutoSearchJob,
} from "@/lib/auto-search-ingest";
import {
  AUTO_SEARCH_SOURCE,
  AUTO_SEARCH_SOURCES,
  AUTO_SEARCH_SOURCE_LABELS,
  isUrlAllowedForSource,
} from "@/lib/auto-search";
import {
  getAutoSearchOwner,
  isAuthorizedInternalRequest,
} from "@/lib/auto-search-server";
import { normalizeJobUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

const ingestSchema = z.object({
  source: z.enum(AUTO_SEARCH_SOURCES).default(AUTO_SEARCH_SOURCE),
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
  jobText: z
    .string()
    .trim()
    .min(1)
    .max(AUTO_SEARCH_MAX_JOB_TEXT_LENGTH),
});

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
  if (!jobUrl || !isUrlAllowedForSource(job.source, jobUrl)) {
    return NextResponse.json(
      { error: `Очікується коректне посилання ${AUTO_SEARCH_SOURCE_LABELS[job.source]}` },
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

  const result = await ingestAutoSearchJob(profile, { ...job, url: jobUrl });
  return NextResponse.json(result, {
    status: result.status === "not_ready" ? 409 : 200,
  });
}

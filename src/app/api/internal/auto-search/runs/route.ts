import { NextResponse } from "next/server";
import { z } from "zod";
import {
  AUTO_SEARCH_RUN_STATUSES,
  AUTO_SEARCH_SOURCE,
  AUTO_SEARCH_SOURCES,
} from "@/lib/auto-search";
import {
  getAutoSearchOwner,
  isAuthorizedInternalRequest,
  recordSearchRun,
} from "@/lib/auto-search-server";

export const dynamic = "force-dynamic";

const runSchema = z.object({
  source: z.enum(AUTO_SEARCH_SOURCES).default(AUTO_SEARCH_SOURCE),
  status: z.enum(AUTO_SEARCH_RUN_STATUSES),
  message: z.string().trim().max(2000).optional().default(""),
  found: z.number().int().min(0).max(10000).optional().default(0),
  analyzed: z.number().int().min(0).max(10000).optional().default(0),
  recommended: z.number().int().min(0).max(10000).optional().default(0),
  startedAt: z.string().trim().max(60).optional(),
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

  const parsed = runSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Невалідні дані запуску",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  const run = parsed.data;
  const startedAtRaw = run.startedAt ? new Date(run.startedAt) : new Date();
  const startedAt = Number.isNaN(startedAtRaw.getTime())
    ? new Date()
    : startedAtRaw;

  try {
    const profile = await getAutoSearchOwner();
    const created = await recordSearchRun({
      profileId: profile.id,
      source: run.source,
      status: run.status,
      message: run.message || null,
      found: run.found,
      analyzed: run.analyzed,
      recommended: run.recommended,
      startedAt,
    });
    return NextResponse.json({ ok: true, id: created.id });
  } catch (error) {
    console.error("[auto-search] run report failed", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Не вдалося зберегти запуск",
      },
      { status: 503 },
    );
  }
}

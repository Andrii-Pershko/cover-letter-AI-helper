import { NextResponse } from "next/server";
import { z } from "zod";
import { runWebFeedForSource } from "@/lib/auto-search-web";
import { isAuthorizedInternalRequest } from "@/lib/auto-search-server";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

const feedSchema = z.object({
  source: z.literal("dou"),
  content: z.string().min(50).max(2_000_000),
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

  const parsed = feedSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Очікується { source: 'dou', content: '<rss>…' }",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  try {
    const summary = await runWebFeedForSource(
      parsed.data.source,
      parsed.data.content,
    );
    return NextResponse.json(summary);
  } catch (error) {
    console.error("[auto-search-web] web-feed failed", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Не вдалося обробити фід",
      },
      { status: 500 },
    );
  }
}

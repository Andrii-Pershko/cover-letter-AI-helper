import { NextResponse } from "next/server";
import { runWebAutoSearch } from "@/lib/auto-search-web";
import { isAuthorizedInternalRequest } from "@/lib/auto-search-server";

export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function POST(request: Request) {
  if (!isAuthorizedInternalRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let dryRun = false;
  try {
    if ((request.headers.get("content-type") ?? "").includes("application/json")) {
      const body = (await request.json()) as { dryRun?: unknown } | null;
      dryRun = body?.dryRun === true;
    }
  } catch {
    // тіло необов'язкове
  }

  try {
    const summary = await runWebAutoSearch({ dryRun });
    return NextResponse.json(summary);
  } catch (error) {
    console.error("[auto-search-web] manual run failed", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Не вдалося виконати веб-пошук",
      },
      { status: 500 },
    );
  }
}

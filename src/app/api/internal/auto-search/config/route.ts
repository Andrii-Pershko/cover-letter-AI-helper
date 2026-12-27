import { NextResponse } from "next/server";
import {
  getAutoSearchOwner,
  getAutoSearchWorkerConfig,
  isAuthorizedInternalRequest,
} from "@/lib/auto-search-server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorizedInternalRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const profile = await getAutoSearchOwner();
    const config = await getAutoSearchWorkerConfig(profile);
    return NextResponse.json(config);
  } catch (error) {
    console.error("[auto-search] config failed", error);
    const message =
      error instanceof Error
        ? error.message
        : "Не вдалося отримати конфігурацію автопошуку";
    return NextResponse.json({ error: message }, { status: 503 });
  }
}

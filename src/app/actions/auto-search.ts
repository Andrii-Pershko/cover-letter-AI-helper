"use server";

import { revalidatePath } from "next/cache";
import {
  AUTO_SEARCH_KEYWORDS_MAX_LENGTH,
  AUTO_SEARCH_LOCATION_MAX_LENGTH,
  parseAutoSearchDailyAnalysesLimit,
  parseAutoSearchDailyLimit,
  parseAutoSearchMinMatch,
  serializeEnabledSources,
} from "@/lib/auto-search";
import { prisma } from "@/lib/db";
import { getProfile } from "@/lib/profile";

export type AutoSearchActionState = { error?: string; ok?: boolean } | null;

export async function saveAutoSearchSettings(
  _prev: AutoSearchActionState,
  formData: FormData,
): Promise<AutoSearchActionState> {
  const profile = await getProfile();

  const enabled = formData.get("autoSearchEnabled") === "on";

  const sources = serializeEnabledSources(
    formData.getAll("autoSearchSource").map(String),
  );
  if (enabled && !sources) {
    return { error: "Обери хоча б одне джерело пошуку" };
  }

  const keywords = String(formData.get("autoSearchKeywords") ?? "").trim();
  if (keywords.length > AUTO_SEARCH_KEYWORDS_MAX_LENGTH) {
    return {
      error: `Ключові слова — до ${AUTO_SEARCH_KEYWORDS_MAX_LENGTH} символів`,
    };
  }

  const location = String(formData.get("autoSearchLocation") ?? "").trim();
  if (location.length > AUTO_SEARCH_LOCATION_MAX_LENGTH) {
    return {
      error: `Локація — до ${AUTO_SEARCH_LOCATION_MAX_LENGTH} символів`,
    };
  }

  const minMatch = parseAutoSearchMinMatch(
    String(formData.get("autoSearchMinMatch") ?? ""),
  );
  if (typeof minMatch !== "number") return { error: minMatch.error };

  const dailyLimit = parseAutoSearchDailyLimit(
    String(formData.get("autoSearchDailyLimit") ?? ""),
  );
  if (typeof dailyLimit !== "number") return { error: dailyLimit.error };

  const dailyAnalysesLimit = parseAutoSearchDailyAnalysesLimit(
    String(formData.get("autoSearchDailyAnalysesLimit") ?? ""),
  );
  if (typeof dailyAnalysesLimit !== "number") {
    return { error: dailyAnalysesLimit.error };
  }

  await prisma.profile.update({
    where: { id: profile.id },
    data: {
      autoSearchEnabled: enabled,
      autoSearchSources: sources,
      autoSearchKeywords: keywords,
      autoSearchLocation: location,
      autoSearchMinMatch: minMatch,
      autoSearchDailyLimit: dailyLimit,
      autoSearchDailyAnalysesLimit: dailyAnalysesLimit,
    },
  });

  revalidatePath("/", "layout");
  return { ok: true };
}

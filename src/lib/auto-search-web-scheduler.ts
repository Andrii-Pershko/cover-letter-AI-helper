import { runWebAutoSearch } from "@/lib/auto-search-web";

const globalForWebScheduler = globalThis as unknown as {
  __aiclWebSearchSchedulerStarted?: boolean;
};

function positiveNumber(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Планувальник веб-джерел усередині Next.js-сервера.
 * register() з instrumentation.ts викликає це один раз при старті інстансу.
 */
export function startWebAutoSearchScheduler(): void {
  if (globalForWebScheduler.__aiclWebSearchSchedulerStarted) return;
  globalForWebScheduler.__aiclWebSearchSchedulerStarted = true;

  const intervalMinutes = positiveNumber(
    process.env.WEB_SEARCH_INTERVAL_MINUTES,
    60,
  );
  const initialDelaySeconds = positiveNumber(
    process.env.WEB_SEARCH_INITIAL_DELAY_SECONDS,
    20,
  );

  const tick = () => {
    void runWebAutoSearch()
      .then((summary) => {
        if (summary.skipped) {
          console.info("[auto-search-web] skip:", summary.skipped);
          return;
        }
        console.info(
          "[auto-search-web]",
          summary.results
            .map(
              (result) =>
                `${result.source}:${result.status} (${result.analyzed}/${result.found})`,
            )
            .join(", "),
        );
      })
      .catch((error) => {
        console.error("[auto-search-web] cycle failed", error);
      });
  };

  const initial = setTimeout(() => {
    tick();
    const interval = setInterval(tick, intervalMinutes * 60_000);
    (interval as { unref?: () => void }).unref?.();
  }, initialDelaySeconds * 1000);
  (initial as { unref?: () => void }).unref?.();

  console.info(
    `[auto-search-web] scheduler started: initial ${initialDelaySeconds}s, interval ${intervalMinutes} min`,
  );
}

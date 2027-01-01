import { AutoSearchForm } from "@/components/vacancies/auto-search-form";
import {
  JobLeadList,
  type JobLeadListItem,
} from "@/components/vacancies/job-lead-list";
import { buttonClassName } from "@/components/ui/button";
import { Card, PageHeader } from "@/components/ui/card";
import {
  AUTO_SEARCH_SOURCE_LABELS,
  AUTO_SEARCH_SOURCES,
  deriveSearchKeywords,
  deriveSearchLocation,
  parseEnabledSources,
} from "@/lib/auto-search";
import { isSearchWorkerStale } from "@/lib/auto-search-server";
import { prisma } from "@/lib/db";
import { getProfile } from "@/lib/profile";
import { formatKyivDateTime, startOfKyivDay } from "@/lib/time";
import { cn } from "@/lib/utils";
import Link from "next/link";

export const dynamic = "force-dynamic";

const runStatusView: Record<
  string,
  { title: string; tone: "green" | "yellow" | "red" | "muted" }
> = {
  ok: { title: "Останній цикл завершено", tone: "green" },
  error: { title: "Помилка циклу", tone: "red" },
  auth_required: { title: "Потрібне перелогінення LinkedIn", tone: "yellow" },
  limit_reached: { title: "Денний ліміт досягнуто", tone: "yellow" },
  disabled: { title: "Автопошук вимкнено", tone: "muted" },
};

const sourceRunStatusView: Record<
  string,
  { title: string; tone: "green" | "yellow" | "red" | "muted" }
> = {
  ok: { title: "OK", tone: "green" },
  error: { title: "Помилка", tone: "red" },
  auth_required: { title: "Потрібен вхід", tone: "yellow" },
  limit_reached: { title: "Ліміт", tone: "yellow" },
  disabled: { title: "Вимкнено", tone: "muted" },
};

const toneClass: Record<string, string> = {
  green: "bg-[rgb(80_180_140_/_0.18)] text-match-green",
  yellow: "bg-[rgb(232_180_80_/_0.2)] text-match-yellow",
  red: "bg-[rgb(220_120_110_/_0.18)] text-match-red",
  muted: "bg-white/40 text-muted",
};

export default async function VacanciesPage({
  searchParams,
}: {
  searchParams: Promise<{ all?: string }>;
}) {
  const profile = await getProfile();
  const { all: allRaw } = await searchParams;
  const showAll = allRaw === "1";
  const dayStart = startOfKyivDay();

  const [
    recommendedToday,
    analysesToday,
    runs,
    leads,
    recommendedTotal,
    allTotal,
  ] = await Promise.all([
    prisma.jobLead.count({
      where: {
        profileId: profile.id,
        status: "recommended",
        analyzedAt: { gte: dayStart },
      },
    }),
    prisma.jobLead.count({
      where: { profileId: profile.id, analyzedAt: { gte: dayStart } },
    }),
    prisma.searchRun.findMany({
      where: { profileId: profile.id },
      orderBy: { startedAt: "desc" },
      take: 30,
    }),
    prisma.jobLead.findMany({
      where: {
        profileId: profile.id,
        ...(showAll ? {} : { status: "recommended" }),
      },
      orderBy: [
        { analyzedAt: { sort: "desc", nulls: "last" } },
        { createdAt: "desc" },
      ],
      take: 100,
      include: {
        analysis: {
          select: {
            id: true,
            matchMin: true,
            matchMax: true,
            recommendation: true,
            coverLetter: true,
            usedProjectTitle: true,
            companyName: true,
            jobTitle: true,
            pipelineStatus: true,
          },
        },
      },
    }),
    prisma.jobLead.count({
      where: { profileId: profile.id, status: "recommended" },
    }),
    prisma.jobLead.count({ where: { profileId: profile.id } }),
  ]);

  const lastRun = runs[0] ?? null;
  const latestBySource = new Map<string, (typeof runs)[number]>();
  for (const run of runs) {
    if (!latestBySource.has(run.source)) latestBySource.set(run.source, run);
  }
  const enabledSources = parseEnabledSources(profile.autoSearchSources);
  const derivedKeywords = deriveSearchKeywords(profile);
  const derivedLocation = deriveSearchLocation(profile);
  const workerIsStale = isSearchWorkerStale(profile, lastRun);
  const statusView = lastRun
    ? (runStatusView[lastRun.status] ?? {
        title: lastRun.status,
        tone: "muted" as const,
      })
    : null;

  return (
    <>
      <PageHeader
        title="Пошук вакансій"
        description="Автопошук вакансій: LinkedIn через серверний браузер, Djinni та DOU через RSS, плюс опційні remote-джерела. Раз на годину сервер аналізує нові вакансії й додає рекомендовані. Лист готується автоматично, відгук — тільки вручну."
        action={
          <Link
            href={showAll ? "/vacancies" : "/vacancies?all=1"}
            className={buttonClassName("secondary", "shrink-0")}
          >
            {showAll
              ? `Лише рекомендовані (${recommendedTotal})`
              : `Показати всі (${allTotal})`}
          </Link>
        }
      />

      <div className="flex flex-col gap-6">
        <AutoSearchForm
          settings={{
            enabled: profile.autoSearchEnabled,
            sources: enabledSources,
            keywords: profile.autoSearchKeywords,
            location: profile.autoSearchLocation,
            minMatch: profile.autoSearchMinMatch,
            dailyLimit: profile.autoSearchDailyLimit,
            dailyAnalysesLimit: profile.autoSearchDailyAnalysesLimit,
            derivedKeywords,
            derivedLocation,
          }}
        />

        <Card muted>
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <h2 className="text-xl font-semibold tracking-tight text-ink">
                Статус автопошуку
              </h2>
              <p className="mt-1 text-sm text-muted">
                Сьогодні:{" "}
                <span className="font-medium text-ink">
                  {recommendedToday}
                </span>{" "}
                із {profile.autoSearchDailyLimit} рекомендованих ·{" "}
                <span className="font-medium text-ink">{analysesToday}</span> із{" "}
                {profile.autoSearchDailyAnalysesLimit} аналізів.{" "}
                {profile.autoSearchEnabled
                  ? "Перевірка — щогодини."
                  : "Автопошук вимкнений."}
              </p>

              {lastRun && statusView ? (
                <div className="mt-4 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        "rounded-full px-3 py-1 text-xs font-medium",
                        toneClass[statusView.tone],
                      )}
                    >
                      {statusView.title}
                    </span>
                    <span className="text-xs text-muted">
                      {formatKyivDateTime(lastRun.startedAt)}
                    </span>
                  </div>
                  <p className="text-sm leading-6 text-muted">
                    Знайдено нових: {lastRun.found} · проаналізовано:{" "}
                    {lastRun.analyzed} · рекомендовано: {lastRun.recommended}
                  </p>
                  {lastRun.message ? (
                    <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink/80">
                      {lastRun.message}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="mt-4 text-sm leading-6 text-muted">
                  {profile.autoSearchEnabled
                    ? "Ще не було жодного циклу. Веб-джерела стартують у застосунку (перша перевірка за ~20 с після старту, далі щогодини), LinkedIn — у контейнері linkedin-worker."
                    : "Увімкни автопошук вище, і обрані джерела почнуть перевірятися."}
                </p>
              )}

              <div className="mt-4 grid gap-2 sm:grid-cols-2">
                {AUTO_SEARCH_SOURCES.map((source) => {
                  const run = latestBySource.get(source);
                  const enabled = enabledSources.includes(source);
                  const view = run
                    ? (sourceRunStatusView[run.status] ?? {
                        title: run.status,
                        tone: "muted" as const,
                      })
                    : null;
                  return (
                    <div
                      key={source}
                      className={cn(
                        "glass-row flex flex-col gap-1 rounded-[14px] px-3.5 py-2.5",
                        !enabled && "opacity-60",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-ink">
                          {AUTO_SEARCH_SOURCE_LABELS[source]}
                          {!enabled ? " · вимкнено" : ""}
                        </span>
                        {run && view ? (
                          <span
                            className={cn(
                              "rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                              toneClass[view.tone],
                            )}
                          >
                            {view.title}
                          </span>
                        ) : (
                          <span className="text-xs text-muted">
                            ще не запускалось
                          </span>
                        )}
                      </div>
                      {run ? (
                        <span className="text-xs text-muted">
                          {formatKyivDateTime(run.startedAt)} · знайдено{" "}
                          {run.found} · проаналізовано {run.analyzed} ·
                          рекомендовано {run.recommended}
                        </span>
                      ) : null}
                      {run && run.status !== "ok" && run.message ? (
                        <span className="whitespace-pre-wrap break-words text-xs leading-5 text-muted">
                          {run.message}
                        </span>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {workerIsStale ? (
                <p className="mt-3 rounded-2xl bg-[rgb(232_180_80_/_0.2)] px-3.5 py-2 text-sm leading-6 text-match-yellow">
                  Останній цикл був понад 2 години тому. Перевір, що застосунок
                  працює (веб-джерела) і контейнер linkedin-worker запущений.
                </p>
              ) : null}
            </div>

            <details className="glass-row w-full rounded-[16px] px-4 py-3 text-sm text-ink lg:max-w-md">
              <summary className="cursor-pointer font-medium">
                Як залогінити LinkedIn у worker’і
              </summary>
              <ol className="mt-3 flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-6 text-muted">
                <li>
                  Worker тримає Chromium із входом у LinkedIn на сервері; сесія
                  зберігається у volume{" "}
                  <code className="text-ink">linkedin_profile</code>.
                </li>
                <li>
                  Підключись до сервера по SSH-тунелю:{" "}
                  <code className="break-all text-ink">
                    ssh -L 6080:127.0.0.1:6080 user@server
                  </code>
                  .
                </li>
                <li>
                  Відкрий{" "}
                  <code className="break-all text-ink">
                    http://localhost:6080/vnc.html?autoconnect=1&amp;resize=scale
                  </code>{" "}
                  і увійди у свій LinkedIn (2FA/капчу проходиш сам).
                </li>
                <li>
                  Після входу worker продовжить цикл. Якщо сесія протухне, у
                  статусі з’явиться «Потрібне перелогінення LinkedIn».
                </li>
              </ol>
            </details>
          </div>
        </Card>

        <div>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-xl font-semibold tracking-tight text-ink">
              {showAll ? "Усі знайдені вакансії" : "Рекомендовані вакансії"}
            </h2>
            <span className="text-sm text-muted">
              {showAll ? allTotal : recommendedTotal}
            </span>
          </div>
          <JobLeadList leads={leads as JobLeadListItem[]} showAll={showAll} />
        </div>
      </div>
    </>
  );
}

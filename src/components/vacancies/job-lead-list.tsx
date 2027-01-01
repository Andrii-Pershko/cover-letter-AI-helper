import { buttonClassName } from "@/components/ui/button";
import { AUTO_SEARCH_SOURCE_LABELS } from "@/lib/auto-search";
import { cn } from "@/lib/utils";
import { formatKyivDateTime } from "@/lib/time";
import { ExternalLink } from "lucide-react";
import Link from "next/link";

export type JobLeadListItem = {
  id: string;
  source: string;
  externalId: string;
  url: string;
  title: string;
  company: string;
  location: string;
  status: string;
  matchAvg: number | null;
  error: string | null;
  createdAt: Date;
  analyzedAt: Date | null;
  analysisId: string | null;
  analysis: {
    id: string;
    matchMin: number;
    matchMax: number;
    recommendation: string;
    coverLetter: string | null;
    usedProjectTitle: string | null;
    companyName: string | null;
    jobTitle: string | null;
    pipelineStatus: string | null;
  } | null;
};

const statusBadge: Record<string, { label: string; className: string }> = {
  recommended: {
    label: "Рекомендовано",
    className: "bg-[rgb(80_180_140_/_0.18)] text-match-green",
  },
  skipped: {
    label: "Нижче порогу",
    className: "bg-white/40 text-muted",
  },
  failed: {
    label: "Помилка",
    className: "bg-[rgb(220_120_110_/_0.18)] text-match-red",
  },
  pending: {
    label: "В обробці",
    className: "bg-[rgb(232_180_80_/_0.2)] text-match-yellow",
  },
};

export function JobLeadList({
  leads,
  showAll,
}: {
  leads: JobLeadListItem[];
  showAll: boolean;
}) {
  if (leads.length === 0) {
    return (
      <div className="glass-card-muted px-5 py-10 text-center">
        <p className="text-sm text-muted">
          {showAll
            ? "Ще немає жодної знайденої вакансії."
            : "Ще немає рекомендованих вакансій. Увімкни автопошук вище — обрані джерела почнуть перевірятися щогодини."}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {leads.map((lead) => {
        const badge = statusBadge[lead.status] ?? {
          label: lead.status,
          className: "bg-white/40 text-muted",
        };
        return (
          <article
            key={lead.id}
            className="glass-row rounded-[18px] px-4 py-4 sm:px-5"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[rgb(80_180_190_/_0.16)] px-2.5 py-0.5 text-[11px] font-medium text-ink/80">
                    {AUTO_SEARCH_SOURCE_LABELS[lead.source as keyof typeof AUTO_SEARCH_SOURCE_LABELS] ??
                      lead.source}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                  {lead.analysis?.coverLetter ? (
                    <span className="rounded-full bg-[rgb(80_180_190_/_0.16)] px-2.5 py-0.5 text-[11px] font-medium text-ink/80">
                      Лист готовий
                    </span>
                  ) : null}
                  {lead.analysis?.pipelineStatus ? (
                    <span className="rounded-full bg-[rgb(80_180_140_/_0.18)] px-2.5 py-0.5 text-[11px] font-medium text-match-green">
                      Подано
                    </span>
                  ) : null}
                  {lead.analysis ? (
                    <span className="text-sm font-semibold text-ink">
                      {lead.analysis.matchMin}–{lead.analysis.matchMax}%
                    </span>
                  ) : lead.matchAvg != null ? (
                    <span className="text-sm font-semibold text-ink">
                      ≈{lead.matchAvg}%
                    </span>
                  ) : null}
                </div>

                <h3 className="mt-2 text-base font-semibold tracking-tight text-ink sm:text-lg">
                  {lead.title}
                </h3>
                <p className="mt-0.5 text-sm text-muted">
                  {[lead.company, lead.location].filter(Boolean).join(" · ") ||
                    "—"}
                </p>
                <p className="mt-1 text-xs text-muted">
                  Знайдено {formatKyivDateTime(lead.createdAt)}
                  {lead.analyzedAt
                    ? ` · проаналізовано ${formatKyivDateTime(lead.analyzedAt)}`
                    : ""}
                </p>
                {lead.error ? (
                  <p className="mt-2 text-sm leading-6 text-match-red">
                    {lead.error}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <a
                  href={lead.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClassName("secondary", "px-3 py-2 text-xs")}
                >
                  Вакансія
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
                {lead.analysisId ? (
                  <Link
                    href={`/analyses/${lead.analysisId}`}
                    className={buttonClassName("primary", "px-3 py-2 text-xs")}
                  >
                    {lead.analysis?.coverLetter ? "Лист і відгук" : "Аналіз"}
                  </Link>
                ) : null}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

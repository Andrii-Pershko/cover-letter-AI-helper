"use client";

import {
  saveAutoSearchSettings,
  type AutoSearchActionState,
} from "@/app/actions/auto-search";
import { Button } from "@/components/ui/button";
import { Card, FormMessage } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import {
  AUTO_SEARCH_SOURCE_LABELS,
  AUTO_SEARCH_SOURCES,
} from "@/lib/auto-search";
import { useActionState } from "react";

type AutoSearchSettings = {
  enabled: boolean;
  sources: string[];
  keywords: string;
  location: string;
  minMatch: number;
  dailyLimit: number;
  dailyAnalysesLimit: number;
  derivedKeywords: string;
  derivedLocation: string;
};

export function AutoSearchForm({ settings }: { settings: AutoSearchSettings }) {
  const [state, action, pending] = useActionState<
    AutoSearchActionState,
    FormData
  >(saveAutoSearchSettings, null);

  return (
    <Card>
      <h2 className="text-xl font-semibold tracking-tight text-ink">
        Автопошук вакансій
      </h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-muted">
        Раз на годину сервер перевіряє вибрані джерела, аналізує нові
        релевантні вакансії й додає сюди ті, що проходять поріг. Для кожної
        рекомендованої вакансії готується cover letter. Автовідгуків немає — ти
        сам вирішуєш, на що подаватися. LinkedIn працює через серверний
        браузер, решта джерел — напряму через RSS/API.
      </p>

      <form action={action} className="mt-6 flex flex-col gap-5">
        <label className="glass-row flex cursor-pointer items-start gap-3 rounded-[16px] px-4 py-3">
          <input
            type="checkbox"
            name="autoSearchEnabled"
            defaultChecked={settings.enabled}
            className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]"
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-ink">
              Увімкнути автопошук
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-muted">
              Обрані джерела перевірятимуться щогодини, поки ця опція увімкнена.
            </span>
          </span>
        </label>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium text-ink">Джерела</legend>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {AUTO_SEARCH_SOURCES.map((source) => (
              <label
                key={source}
                className="glass-row flex cursor-pointer items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-sm text-ink transition-colors duration-200 hover:bg-white/50"
              >
                <input
                  type="checkbox"
                  name="autoSearchSource"
                  value={source}
                  defaultChecked={settings.sources.includes(source)}
                  className="size-4 shrink-0 accent-[var(--accent)]"
                />
                <span>{AUTO_SEARCH_SOURCE_LABELS[source]}</span>
              </label>
            ))}
          </div>
          <p className="text-xs leading-5 text-muted">
            Djinni, DOU, Remotive і We Work Remotely тягнуться напряму із
            сервера. Remotive та We Work Remotely — англомовні remote-джерела;
            якщо не хочеш англомовних вакансій, просто вимкни їх.
          </p>
        </fieldset>

        <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
          <Field
            label="Ключові слова для пошуку"
            htmlFor="autoSearchKeywords"
            hint="порожньо — з профілю"
            className="sm:col-span-2"
          >
            <Input
              id="autoSearchKeywords"
              name="autoSearchKeywords"
              defaultValue={settings.keywords}
              placeholder={settings.derivedKeywords}
              maxLength={500}
              autoComplete="off"
            />
          </Field>
          <Field
            label="Локація"
            htmlFor="autoSearchLocation"
            hint="порожньо — з профілю"
            className="sm:col-span-2"
          >
            <Input
              id="autoSearchLocation"
              name="autoSearchLocation"
              defaultValue={settings.location}
              placeholder={settings.derivedLocation || "Ukraine"}
              maxLength={200}
              autoComplete="off"
            />
          </Field>
          <Field
            label="Мінімальний match, %"
            htmlFor="autoSearchMinMatch"
            hint="від цього порогу — у рекомендовані"
          >
            <Input
              id="autoSearchMinMatch"
              name="autoSearchMinMatch"
              type="number"
              min={1}
              max={100}
              required
              defaultValue={settings.minMatch}
              inputMode="numeric"
            />
          </Field>
          <Field
            label="Ліміт рекомендованих на день"
            htmlFor="autoSearchDailyLimit"
            hint="1–100"
          >
            <Input
              id="autoSearchDailyLimit"
              name="autoSearchDailyLimit"
              type="number"
              min={1}
              max={100}
              required
              defaultValue={settings.dailyLimit}
              inputMode="numeric"
            />
          </Field>
          <Field
            label="Запобіжник: аналізів на день"
            htmlFor="autoSearchDailyAnalysesLimit"
            hint="1–200; захищає квоту Gemini"
            className="sm:col-span-2"
          >
            <Input
              id="autoSearchDailyAnalysesLimit"
              name="autoSearchDailyAnalysesLimit"
              type="number"
              min={1}
              max={200}
              required
              defaultValue={settings.dailyAnalysesLimit}
              inputMode="numeric"
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={pending}>
            {pending ? "Зберігаю…" : "Зберегти налаштування"}
          </Button>
          <FormMessage error={state?.error} ok={state?.ok} />
        </div>
      </form>
    </Card>
  );
}

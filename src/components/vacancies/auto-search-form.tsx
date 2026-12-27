"use client";

import {
  saveAutoSearchSettings,
  type AutoSearchActionState,
} from "@/app/actions/auto-search";
import { Button } from "@/components/ui/button";
import { Card, FormMessage } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { useActionState } from "react";

type AutoSearchSettings = {
  enabled: boolean;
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
        Автопошук LinkedIn
      </h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-muted">
        Серверний worker раз на годину переглядає нові вакансії LinkedIn,
        аналізує їх і додає сюди ті, що проходять поріг. Для кожної
        рекомендованої вакансії готується cover letter. Автовідгуків немає — ти
        сам вирішуєш, на що подаватися.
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
              Worker перевірятиме LinkedIn щогодини, поки ця опція увімкнена.
            </span>
          </span>
        </label>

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

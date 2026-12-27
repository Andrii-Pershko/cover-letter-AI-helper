export const KYIV_TIME_ZONE = "Europe/Kyiv";

type DateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const kyivPartsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: KYIV_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function getKyivParts(date: Date): DateParts {
  const result: DateParts = {
    year: 0,
    month: 0,
    day: 0,
    hour: 0,
    minute: 0,
    second: 0,
  };
  for (const part of kyivPartsFormatter.formatToParts(date)) {
    if (part.type in result) {
      result[part.type as keyof DateParts] = Number(part.value);
    }
  }
  return result;
}

/** Момент початку поточної доби за київським часом. */
export function startOfKyivDay(now: Date = new Date()): Date {
  const parts = getKyivParts(now);
  let guess = Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0);

  // Узгоджуємо UTC-мітку з локальним часом Києва (з урахуванням літнього часу).
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = getKyivParts(new Date(guess));
    const localAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
    );
    const diff = localAsUtc - guess;
    if (diff === 0) break;
    guess -= diff;
  }

  return new Date(guess);
}

export function formatKyivDateTime(date: Date): string {
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone: KYIV_TIME_ZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

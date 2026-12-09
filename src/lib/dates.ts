import { runJxa } from "./jxa.js";

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_OF_DAY = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

// OmniFocus's factory defaults, used if the user's settings can't be read.
const FALLBACK_TIMES = { due: "17:00", defer: "00:00" };

export interface DefaultTimes {
  due: string;
  defer: string;
}

export function isDateOnly(input: string): boolean {
  return DATE_ONLY.test(input);
}

/**
 * Parse a user-supplied date. A bare date ("2026-03-15") is a calendar day in
 * the local time zone at `timeOfDay` ("HH:MM[:SS]", default midnight) — not
 * UTC midnight, which is what `new Date("2026-03-15")` gives. Anything else
 * goes to `new Date`, so a datetime without an offset is local time and one
 * with an offset or Z is honoured. Returns null if the input is invalid.
 */
export function parseDateInput(
  input: string,
  timeOfDay = "00:00",
): Date | null {
  const dateMatch = DATE_ONLY.exec(input);
  if (!dateMatch) {
    const parsed = new Date(input);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  const [, y, mo, d] = dateMatch.map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const timeMatch = TIME_OF_DAY.exec(timeOfDay);
  const [h, mi, s] = timeMatch
    ? [Number(timeMatch[1]), Number(timeMatch[2]), Number(timeMatch[3] ?? 0)]
    : [0, 0, 0];

  const date = new Date(y, mo - 1, d, h, mi, s);
  // Reject days that roll over, e.g. 2026-02-30.
  if (
    date.getFullYear() !== y ||
    date.getMonth() !== mo - 1 ||
    date.getDate() !== d
  ) {
    return null;
  }
  return date;
}

/**
 * Read the default due and defer times from OmniFocus settings, so that a
 * date-only input lands where it would if typed into OmniFocus itself.
 */
export async function getDefaultTimes(): Promise<DefaultTimes> {
  try {
    const raw = await runJxa(`
      function run() {
        const app = Application('OmniFocus');
        return app.evaluateJavascript(
          'JSON.stringify({due: settings.objectForKey("DefaultDueTime"), defer: settings.objectForKey("DefaultStartTime")})'
        );
      }
    `);
    const parsed = JSON.parse(raw) as Partial<DefaultTimes>;
    return {
      due:
        typeof parsed.due === "string" && TIME_OF_DAY.test(parsed.due)
          ? parsed.due
          : FALLBACK_TIMES.due,
      defer:
        typeof parsed.defer === "string" && TIME_OF_DAY.test(parsed.defer)
          ? parsed.defer
          : FALLBACK_TIMES.defer,
    };
  } catch {
    return FALLBACK_TIMES;
  }
}

/**
 * Format an ISO timestamp from OmniFocus as local time with its UTC offset,
 * e.g. "2026-03-15T08:30:00+09:00", so the calendar day reads correctly.
 */
export function formatLocalDate(iso: string): string {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return iso;

  const pad = (n: number) => String(n).padStart(2, "0");
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

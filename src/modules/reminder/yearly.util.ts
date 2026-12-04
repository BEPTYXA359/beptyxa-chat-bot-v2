import { ReminderDocument } from './reminder.types';
import {
  formatDateRu,
  getTzParts,
  isRealDateString,
  toDateString,
} from '../../shared/utils/timezone.util';
import { pluralRu } from '../../shared/utils/text.util';

const DAY_MS = 86_400_000;

type YearlySource = Pick<
  ReminderDocument,
  'message' | 'date' | 'kind' | 'birthYear' | 'personName' | 'remindDaysBefore'
>;

export type YearlyPhase =
  | { kind: 'main'; year: number; month: number; day: number; age?: number }
  | {
      kind: 'advance';
      daysBefore: number;
      year: number;
      month: number;
      day: number;
      age?: number;
    };

export type MainOccurrence = Extract<YearlyPhase, { kind: 'main' }>;

/** 'YYYY-MM-DD' → месяц и день события; null для невалидной даты */
export function parseYearlyDate(date: string | undefined): { month: number; day: number } | null {
  if (!date || !isRealDateString(date)) return null;
  const [, month, day] = date.split('-').map(Number);
  return { month, day };
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

/** День события в конкретном году: 29 февраля в невисокосный год переносится на 28-е */
export function resolveYearlyDay(month: number, day: number, year: number): number {
  return month === 2 && day === 29 && !isLeapYear(year) ? 28 : day;
}

const dayNumber = (year: number, month: number, day: number): number =>
  Math.floor(Date.UTC(year, month - 1, day) / DAY_MS);

export function buildMainOccurrence(
  source: YearlySource,
  year: number,
  month: number,
  day: number,
): MainOccurrence {
  const age = source.birthYear === undefined ? undefined : year - source.birthYear;
  return {
    kind: 'main',
    year,
    month,
    day,
    ...(age !== undefined && age > 0 ? { age } : {}),
  };
}

/**
 * Что отправить сегодня по ежегодному напоминанию: основное сообщение в день события,
 * предуведомление за N дней из remindDaysBefore или ничего.
 */
export function getYearlyPhase(
  source: YearlySource,
  timezone: string,
  now: Date,
): YearlyPhase | null {
  const parsed = parseYearlyDate(source.date);
  if (!parsed) return null;

  const today = getTzParts(now, timezone);
  const todayNumber = dayNumber(today.y, today.m, today.d);

  let year = today.y;
  let day = resolveYearlyDay(parsed.month, parsed.day, year);
  let daysBefore = dayNumber(year, parsed.month, day) - todayNumber;
  if (daysBefore < 0) {
    // событие в этом году уже прошло — считаем до следующего года
    year += 1;
    day = resolveYearlyDay(parsed.month, parsed.day, year);
    daysBefore = dayNumber(year, parsed.month, day) - todayNumber;
  }

  if (daysBefore === 0) {
    return buildMainOccurrence(source, year, parsed.month, day);
  }
  if (!source.remindDaysBefore?.includes(daysBefore)) return null;

  return { ...buildMainOccurrence(source, year, parsed.month, day), kind: 'advance', daysBefore };
}

/** «Завтра» или «Через N дней» */
function formatWhen(daysBefore: number): string {
  if (daysBefore === 1) return 'Завтра';
  return `Через ${daysBefore} ${pluralRu(daysBefore, 'день', 'дня', 'дней')}`;
}

export function buildYearlyMessage(
  source: YearlySource,
  phase: YearlyPhase,
  isOverdue = false,
): string {
  const date = formatDateRu(toDateString(phase.year, phase.month, phase.day));
  const ageLabel = phase.age ? `${phase.age} ${pluralRu(phase.age, 'год', 'года', 'лет')}` : '';

  if (phase.kind === 'main') {
    if (source.kind !== 'birthday') return source.message;
    // при догоняющей отправке «Сегодня» заменяется на реальную дату события
    const when = isOverdue ? date : 'Сегодня';
    const verb = isOverdue ? 'исполнилось' : 'исполняется';
    return `🎂 ${when} день рождения: ${source.personName ?? source.message}${
      ageLabel ? ` — ${verb} ${ageLabel}` : ''
    }!`;
  }

  if (source.kind === 'birthday') {
    const when =
      phase.daysBefore === 1 ? `Завтра, ${date},` : `${formatWhen(phase.daysBefore)} (${date})`;
    return `🎂 ${when} день рождения: ${source.personName ?? source.message}${
      ageLabel ? `, исполнится ${ageLabel}` : ''
    }`;
  }

  return `⏰ ${formatWhen(phase.daysBefore)} (${date}): ${source.message}`;
}

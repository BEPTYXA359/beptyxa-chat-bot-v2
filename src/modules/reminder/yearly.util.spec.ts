import { describe, expect, it } from 'vitest';
import {
  buildYearlyMessage,
  getYearlyPhase,
  parseYearlyDate,
  resolveYearlyDay,
} from './yearly.util';

const TZ = 'Europe/Moscow';

describe('parseYearlyDate', () => {
  it('разбирает существующую дату на месяц и день', () => {
    expect(parseYearlyDate('2020-02-29')).toEqual({ month: 2, day: 29 });
    expect(parseYearlyDate('1996-12-31')).toEqual({ month: 12, day: 31 });
  });

  it('отбрасывает несуществующую и отсутствующую дату', () => {
    expect(parseYearlyDate('2026-02-29')).toBeNull();
    expect(parseYearlyDate('2026-13-01')).toBeNull();
    expect(parseYearlyDate('15.05')).toBeNull();
    expect(parseYearlyDate(undefined)).toBeNull();
  });
});

describe('resolveYearlyDay', () => {
  it('переносит 29 февраля на 28-е в невисокосный год', () => {
    expect(resolveYearlyDay(2, 29, 2027)).toBe(28);
    expect(resolveYearlyDay(2, 29, 1900)).toBe(28);
  });

  it('оставляет 29 февраля в високосный год и не трогает остальные даты', () => {
    expect(resolveYearlyDay(2, 29, 2028)).toBe(29);
    expect(resolveYearlyDay(2, 29, 2000)).toBe(29);
    expect(resolveYearlyDay(2, 28, 2027)).toBe(28);
    expect(resolveYearlyDay(7, 2, 2027)).toBe(2);
  });
});

describe('getYearlyPhase', () => {
  const birthday = {
    message: 'Мама',
    personName: 'Мама',
    kind: 'birthday' as const,
    date: '1962-05-15',
    birthYear: 1962,
  };

  it('возвращает основное событие в день рождения с возрастом', () => {
    const phase = getYearlyPhase(birthday, TZ, new Date('2026-05-15T09:00:10Z'));

    expect(phase).toEqual({ kind: 'main', year: 2026, month: 5, day: 15, age: 64 });
  });

  it('не показывает возраст, если год рождения неизвестен или совпадает с годом события', () => {
    const withoutYear = getYearlyPhase(
      { ...birthday, birthYear: undefined },
      TZ,
      new Date('2026-05-15T09:00:10Z'),
    );
    const sameYear = getYearlyPhase(
      { ...birthday, birthYear: 2026 },
      TZ,
      new Date('2026-05-15T09:00:10Z'),
    );

    expect(withoutYear).toEqual({ kind: 'main', year: 2026, month: 5, day: 15 });
    expect(sameYear).toEqual({ kind: 'main', year: 2026, month: 5, day: 15 });
  });

  it('определяет день события по часовому поясу напоминания', () => {
    const phase = getYearlyPhase(birthday, TZ, new Date('2026-05-14T22:30:00Z'));

    expect(phase).toMatchObject({ kind: 'main', day: 15 });
  });

  it('молчит в остальные дни, если предуведомления не настроены', () => {
    expect(getYearlyPhase(birthday, TZ, new Date('2026-05-14T09:00:10Z'))).toBeNull();
    expect(getYearlyPhase(birthday, TZ, new Date('2026-05-16T09:00:10Z'))).toBeNull();
  });

  it('возвращает предуведомление за настроенное число дней', () => {
    const withNotices = { ...birthday, remindDaysBefore: [1, 3] };

    expect(getYearlyPhase(withNotices, TZ, new Date('2026-05-12T09:00:10Z'))).toMatchObject({
      kind: 'advance',
      daysBefore: 3,
    });
    expect(getYearlyPhase(withNotices, TZ, new Date('2026-05-14T09:00:10Z'))).toMatchObject({
      kind: 'advance',
      daysBefore: 1,
    });
    expect(getYearlyPhase(withNotices, TZ, new Date('2026-05-13T09:00:10Z'))).toBeNull();
  });

  it('считает предуведомления через Новый год', () => {
    const newYear = { ...birthday, date: '2020-01-02', remindDaysBefore: [1, 3] };

    expect(getYearlyPhase(newYear, TZ, new Date('2026-12-30T09:00:10Z'))).toMatchObject({
      kind: 'advance',
      daysBefore: 3,
      year: 2027,
    });
    expect(getYearlyPhase(newYear, TZ, new Date('2027-01-01T09:00:10Z'))).toMatchObject({
      kind: 'advance',
      daysBefore: 1,
    });
    expect(getYearlyPhase(newYear, TZ, new Date('2026-12-31T09:00:10Z'))).toBeNull();
    expect(getYearlyPhase(newYear, TZ, new Date('2027-01-02T09:00:10Z'))).toMatchObject({
      kind: 'main',
      year: 2027,
    });
  });

  it('переносит 29 февраля на 28-е в невисокосный год', () => {
    const leapDay = {
      ...birthday,
      date: '2000-02-29',
      birthYear: undefined,
      remindDaysBefore: [1],
    };

    expect(getYearlyPhase(leapDay, TZ, new Date('2027-02-27T09:00:10Z'))).toMatchObject({
      kind: 'advance',
      daysBefore: 1,
    });
    expect(getYearlyPhase(leapDay, TZ, new Date('2027-02-28T09:00:10Z'))).toMatchObject({
      kind: 'main',
      day: 28,
    });
    expect(getYearlyPhase(leapDay, TZ, new Date('2028-02-28T09:00:10Z'))).toMatchObject({
      kind: 'advance',
      daysBefore: 1,
    });
    expect(getYearlyPhase(leapDay, TZ, new Date('2028-02-29T09:00:10Z'))).toMatchObject({
      kind: 'main',
      day: 29,
    });
  });

  it('возвращает null без даты', () => {
    expect(
      getYearlyPhase({ ...birthday, date: undefined }, TZ, new Date('2026-05-15T09:00:10Z')),
    ).toBeNull();
  });
});

describe('buildYearlyMessage', () => {
  const birthday = {
    message: 'Мама',
    personName: 'Мама',
    kind: 'birthday' as const,
    date: '1962-05-15',
    birthYear: 1962,
  };

  it('составляет поздравление с возрастом и без него', () => {
    const main = { kind: 'main' as const, year: 2026, month: 5, day: 15, age: 64 };

    expect(buildYearlyMessage(birthday, main)).toBe(
      '🎂 Сегодня день рождения: Мама — исполняется 64 года!',
    );
    expect(buildYearlyMessage(birthday, { ...main, age: 21 })).toBe(
      '🎂 Сегодня день рождения: Мама — исполняется 21 год!',
    );
    expect(buildYearlyMessage(birthday, { ...main, age: 22 })).toBe(
      '🎂 Сегодня день рождения: Мама — исполняется 22 года!',
    );
    expect(buildYearlyMessage(birthday, { ...main, age: undefined })).toBe(
      '🎂 Сегодня день рождения: Мама!',
    );
  });

  it('составляет предуведомление о дне рождения', () => {
    const advance = {
      kind: 'advance' as const,
      daysBefore: 3,
      year: 2026,
      month: 5,
      day: 15,
      age: 64,
    };

    expect(buildYearlyMessage(birthday, advance)).toBe(
      '🎂 Через 3 дня (15 мая) день рождения: Мама, исполнится 64 года',
    );
    expect(buildYearlyMessage(birthday, { ...advance, daysBefore: 1 })).toBe(
      '🎂 Завтра, 15 мая, день рождения: Мама, исполнится 64 года',
    );
  });

  it('при догоняющей отправке называет дату события вместо «Сегодня»', () => {
    const main = { kind: 'main' as const, year: 2026, month: 5, day: 15, age: 64 };

    expect(buildYearlyMessage(birthday, main, true)).toBe(
      '🎂 15 мая день рождения: Мама — исполнилось 64 года!',
    );
    expect(buildYearlyMessage(birthday, { ...main, age: undefined }, true)).toBe(
      '🎂 15 мая день рождения: Мама!',
    );
    expect(buildYearlyMessage(birthday, main, false)).toBe(
      '🎂 Сегодня день рождения: Мама — исполняется 64 года!',
    );
  });

  it('не меняет текст обычного ежегодного напоминания в день события', () => {
    const regular = { message: 'Годовщина свадьбы', kind: 'regular' as const, date: '2020-07-02' };

    expect(buildYearlyMessage(regular, { kind: 'main', year: 2026, month: 7, day: 2 })).toBe(
      'Годовщина свадьбы',
    );
  });

  it('составляет предуведомление обычного ежегодного напоминания', () => {
    const regular = { message: 'Годовщина свадьбы', kind: 'regular' as const, date: '2020-07-02' };

    expect(
      buildYearlyMessage(regular, { kind: 'advance', daysBefore: 7, year: 2026, month: 7, day: 2 }),
    ).toBe('⏰ Через 7 дней (2 июля): Годовщина свадьбы');
    expect(
      buildYearlyMessage(regular, { kind: 'advance', daysBefore: 1, year: 2026, month: 7, day: 2 }),
    ).toBe('⏰ Завтра (2 июля): Годовщина свадьбы');
  });
});

import { describe, expect, it } from 'vitest';
import { createReminderSchema } from './reminder.types';

const validInput = (overrides: object = {}): object => ({
  message: 'Позвонить',
  frequency: 'daily',
  time: '09:00',
  ...overrides,
});

const issuePaths = (input: object): string[] => {
  const result = createReminderSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('createReminderSchema', () => {
  it('принимает обычное напоминание и подставляет regular по умолчанию', () => {
    const result = createReminderSchema.safeParse(validInput());

    expect(result.success).toBe(true);
    expect(result.data?.kind).toBe('regular');
  });

  it('требует сообщение для обычного напоминания', () => {
    expect(issuePaths(validInput({ message: undefined }))).toEqual(['message']);
    expect(createReminderSchema.safeParse(validInput({ message: 'a'.repeat(1001) })).success).toBe(
      false,
    );
  });

  it('требует существующую дату для ежегодного напоминания', () => {
    expect(issuePaths(validInput({ frequency: 'yearly' }))).toEqual(['date']);
    expect(issuePaths(validInput({ frequency: 'yearly', date: '2026-02-30' }))).toEqual(['date']);
    expect(
      createReminderSchema.safeParse(validInput({ frequency: 'yearly', date: '2028-02-29' }))
        .success,
    ).toBe(true);
  });

  it('отвергает дату и предуведомления у не ежегодных напоминаний', () => {
    expect(issuePaths(validInput({ date: '2026-05-15' }))).toEqual(['date']);
    expect(issuePaths(validInput({ remindDaysBefore: [1] }))).toEqual(['remindDaysBefore']);
  });

  it('допускает только уникальные интервалы 1, 3 и 7 для предуведомлений', () => {
    expect(
      createReminderSchema.safeParse(
        validInput({ frequency: 'yearly', date: '2026-05-15', remindDaysBefore: [7, 3, 1] }),
      ).success,
    ).toBe(true);
    expect(
      issuePaths(validInput({ frequency: 'yearly', date: '2026-05-15', remindDaysBefore: [2] })),
    ).toEqual(['remindDaysBefore']);
    expect(
      issuePaths(validInput({ frequency: 'yearly', date: '2026-05-15', remindDaysBefore: [1, 1] })),
    ).toEqual(['remindDaysBefore']);
  });

  it('требует время ЧЧ:ММ у ежегодного напоминания', () => {
    expect(
      issuePaths(
        validInput({ frequency: 'yearly', date: '2026-05-15', time: '2026-05-15T09:00:00.000Z' }),
      ),
    ).toEqual(['time']);
  });

  it('требует имя и ежегодность для дня рождения и не требует сообщения', () => {
    expect(
      issuePaths(validInput({ frequency: 'yearly', date: '2026-05-15', kind: 'birthday' })),
    ).toEqual(['personName']);
    expect(
      issuePaths(validInput({ frequency: 'daily', kind: 'birthday', personName: 'Мама' })),
    ).toEqual(['frequency']);
    expect(
      createReminderSchema.safeParse(
        validInput({
          frequency: 'yearly',
          date: '1962-05-15',
          kind: 'birthday',
          personName: '  Мама  ',
        }),
      ).success,
    ).toBe(true);
  });

  it('отвергает поля дня рождения у обычного напоминания', () => {
    expect(issuePaths(validInput({ personName: 'Мама' }))).toEqual(['personName']);
    expect(issuePaths(validInput({ birthYear: 1962 }))).toEqual(['birthYear']);
  });

  it('не принимает год рождения из будущего', () => {
    const nextYear = new Date().getUTCFullYear() + 1;
    const currentYear = new Date().getUTCFullYear();
    const birthday = {
      frequency: 'yearly',
      date: '2000-05-15',
      kind: 'birthday',
      personName: 'Мама',
    };

    expect(issuePaths(validInput({ ...birthday, birthYear: nextYear }))).toEqual(['birthYear']);
    expect(
      createReminderSchema.safeParse(validInput({ ...birthday, birthYear: currentYear })).success,
    ).toBe(true);
  });

  it('обрезает пробелы и ограничивает длину имени', () => {
    const birthday = { frequency: 'yearly', date: '1962-05-15', kind: 'birthday' };

    expect(
      createReminderSchema.safeParse(validInput({ ...birthday, personName: '   ' })).success,
    ).toBe(false);
    expect(
      createReminderSchema.safeParse(validInput({ ...birthday, personName: 'a'.repeat(65) }))
        .success,
    ).toBe(false);
  });
});

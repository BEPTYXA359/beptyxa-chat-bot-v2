import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import type { Agenda, Job } from 'agenda';
import type { Bot } from 'grammy';
import type { ReminderRepository } from './reminder.repository';
import type { SteamService } from '../steam/steam.service';
import type { ConversionSettingsService } from '../conversion/conversion-settings.service';
import type { BotContext } from '../../bot/bot.types';
import type { ReminderDocument } from './reminder.types';
import type { CreateReminderDto } from './reminder.types';
import type { TelegramUser } from '../../shared/types/telegram.types';

process.env.NODE_ENV = 'development';
const { ReminderService } = await import('./reminder.service');

function createService(repository: Partial<ReminderRepository>, sendRichMessage = vi.fn()) {
  const job = {
    unique: vi.fn(),
    schedule: vi.fn(),
    startDate: vi.fn(),
    repeatEvery: vi.fn(),
    save: vi.fn().mockResolvedValue(undefined),
  };
  const agenda = {
    define: vi.fn(),
    cancel: vi.fn().mockResolvedValue(1),
    create: vi.fn().mockReturnValue(job),
  };
  const service = new ReminderService(
    repository as ReminderRepository,
    agenda as unknown as Agenda,
    { api: { sendRichMessage } } as unknown as Bot<BotContext>,
    {} as SteamService,
    {} as ConversionSettingsService,
  );
  return { service, agenda };
}

function reminder(chatId: number): ReminderDocument {
  return {
    _id: new ObjectId(),
    chatId,
    message: 'test',
    frequency: 'daily',
    time: '12:00',
    timezone: 'UTC',
    createdAt: new Date(),
    createdBy: 111,
    creatorFirstName: 'Test',
  };
}

const dto = {
  message: 'updated',
  frequency: 'daily' as const,
  time: '13:00',
  timezone: 'UTC',
  silent: false,
};

describe('владение напоминаниями', () => {
  it('не обновляет напоминание другого чата', async () => {
    const repository = {
      getById: vi.fn().mockResolvedValue(reminder(-100)),
      update: vi.fn(),
    };
    const { service, agenda } = createService(repository);
    const id = new ObjectId().toString();

    await expect(service.updateReminder(id, -200, dto)).rejects.toThrow('Напоминание не найдено');
    expect(agenda.cancel).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('не удаляет напоминание другого чата', async () => {
    const repository = {
      getById: vi.fn().mockResolvedValue(reminder(-100)),
      delete: vi.fn(),
    };
    const { service, agenda } = createService(repository);
    const id = new ObjectId().toString();

    await expect(service.deleteReminder(id, -200)).rejects.toThrow('Напоминание не найдено');
    expect(agenda.cancel).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
  });
});

describe('доставка напоминаний', () => {
  it('возвращает transient-ошибку в Agenda и не завершает одноразовое напоминание', async () => {
    const document = { ...reminder(-100), frequency: 'once' as const };
    const repository = {
      getById: vi.fn().mockResolvedValue(document),
      update: vi.fn(),
      delete: vi.fn(),
    };
    const { agenda } = createService(
      repository,
      vi.fn().mockRejectedValue(new Error('telegram timeout')),
    );
    const definition = agenda.define.mock.calls.find(([name]) => name === 'send_telegram_reminder');
    const handler = definition?.[1] as (job: Job) => Promise<void>;
    const job = {
      attrs: { data: { reminderId: document._id!.toString(), chatId: -100 } },
    } as Job;

    await expect(handler(job)).rejects.toThrow('telegram timeout');
    expect(repository.update).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('завершает одноразовое напоминание только после успешной отправки', async () => {
    const document = { ...reminder(-100), frequency: 'once' as const };
    const repository = {
      getById: vi.fn().mockResolvedValue(document),
      update: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    const sendRichMessage = vi.fn().mockResolvedValue({});
    const { agenda } = createService(repository, sendRichMessage);
    const definition = agenda.define.mock.calls.find(([name]) => name === 'send_telegram_reminder');
    const handler = definition?.[1] as (job: Job) => Promise<void>;
    const job = {
      attrs: { data: { reminderId: document._id!.toString(), chatId: -100 } },
    } as Job;

    await handler(job);

    expect(sendRichMessage).toHaveBeenCalledOnce();
    expect(repository.update).toHaveBeenCalledWith(document._id!.toString(), {
      lastFiredAt: expect.any(Date),
    });
    expect(repository.delete).toHaveBeenCalledWith(document._id!.toString());
    expect(agenda.cancel).toHaveBeenCalledWith({ data: { reminderId: document._id!.toString() } });
  });

  it('настраивает ограниченный backoff и не повторяет постоянные ошибки Telegram', () => {
    const { agenda } = createService({});
    const definition = agenda.define.mock.calls.find(([name]) => name === 'send_telegram_reminder');
    const options = definition?.[2] as {
      backoff: (context: { error: Error; attempt: number }) => number | null;
    };

    expect(options.backoff({ error: new Error('timeout'), attempt: 1 })).toBe(60_000);
    expect(options.backoff({ error: new Error('timeout'), attempt: 3 })).toBe(240_000);
    expect(options.backoff({ error: new Error('timeout'), attempt: 4 })).toBeNull();
    expect(
      options.backoff({
        error: Object.assign(new Error('blocked'), { error_code: 403 }),
        attempt: 1,
      }),
    ).toBeNull();
  });
});

describe('напоминания через день', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function everyOtherDay(): ReminderDocument {
    return {
      ...reminder(-100),
      frequency: 'every_other_day',
      time: '09:00',
      timezone: 'America/New_York',
      createdAt: new Date('2026-03-07T14:00:00Z'),
    };
  }

  it('планирует локальное время ежедневно вместо фиксированных 48 часов', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-07T12:00:00Z'));
    const document = everyOtherDay();
    const repository = {
      getAll: vi.fn().mockResolvedValue([document]),
      getAgendaJobs: vi.fn().mockResolvedValue([]),
    };
    const { service, agenda } = createService(repository);

    await service.reconcileJobs();

    const job = agenda.create.mock.results[0].value;
    expect(job.repeatEvery).toHaveBeenCalledWith('0 9 * * *', {
      timezone: 'America/New_York',
    });
    expect(job.startDate).not.toHaveBeenCalled();
  });

  it('пересоздаёт сохранённую задачу со старым интервалом 2 days', async () => {
    const document = everyOtherDay();
    const repository = {
      getAll: vi.fn().mockResolvedValue([document]),
      getAgendaJobs: vi.fn().mockResolvedValue([
        {
          reminderId: document._id!.toString(),
          name: 'send_telegram_reminder',
          nextRunAt: new Date('2026-03-09T13:00:00Z'),
          repeatInterval: '2 days',
        },
      ]),
    };
    const { service, agenda } = createService(repository);

    await service.reconcileJobs();

    expect(agenda.cancel).toHaveBeenCalledWith({ data: { reminderId: document._id!.toString() } });
    expect(agenda.create).toHaveBeenCalledOnce();
  });

  it('отправляет только в due day и сохраняет 09:00 после весеннего DST', async () => {
    vi.useFakeTimers();
    const document = everyOtherDay();
    const repository = {
      getById: vi.fn().mockResolvedValue(document),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const sendRichMessage = vi.fn().mockResolvedValue({});
    const { agenda } = createService(repository, sendRichMessage);
    const definition = agenda.define.mock.calls.find(([name]) => name === 'send_telegram_reminder');
    const handler = definition?.[1] as (job: Job) => Promise<void>;
    const job = {
      attrs: { data: { reminderId: document._id!.toString(), chatId: -100 } },
    } as Job;

    vi.setSystemTime(new Date('2026-03-08T13:00:00Z'));
    await handler(job);
    expect(sendRichMessage).not.toHaveBeenCalled();

    vi.setSystemTime(new Date('2026-03-09T13:00:00Z'));
    await handler(job);
    expect(sendRichMessage).toHaveBeenCalledOnce();
  });

  it('догоняет последнее локальное срабатывание после осеннего DST', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-03T14:30:00Z'));
    const document = {
      ...everyOtherDay(),
      createdAt: new Date('2026-11-01T13:00:00Z'),
      lastFiredAt: new Date('2026-11-01T15:01:00Z'),
    };
    const repository = {
      getAll: vi.fn().mockResolvedValue([document]),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const sendRichMessage = vi.fn().mockResolvedValue({});
    const { service } = createService(repository, sendRichMessage);

    await service.catchUpMissed();

    expect(sendRichMessage).toHaveBeenCalledOnce();
    expect(repository.update).toHaveBeenCalledWith(document._id!.toString(), {
      lastFiredAt: new Date('2026-11-03T14:30:00Z'),
    });
  });
});

describe('ежегодные напоминания и дни рождения', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const creator = { id: 111, first_name: 'Test' } as TelegramUser;
  const MSK = 'Europe/Moscow';

  function birthday(overrides: Partial<ReminderDocument> = {}): ReminderDocument {
    return {
      ...reminder(-100),
      kind: 'birthday',
      message: 'Мама',
      personName: 'Мама',
      frequency: 'yearly',
      date: '1962-05-15',
      birthYear: 1962,
      time: '09:00',
      timezone: MSK,
      silent: true,
      ...overrides,
    };
  }

  function reminderHandler(agenda: { define: ReturnType<typeof vi.fn> }) {
    const definition = agenda.define.mock.calls.find(([name]) => name === 'send_telegram_reminder');
    return definition?.[1] as (job: Job) => Promise<void>;
  }

  function jobFor(document: ReminderDocument): Job {
    return {
      attrs: { data: { reminderId: document._id!.toString(), chatId: -100 } },
    } as Job;
  }

  function createYearlyService(document: ReminderDocument) {
    const repository = {
      getById: vi.fn().mockResolvedValue(document),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const sendRichMessage = vi.fn().mockResolvedValue({});
    const { service, agenda } = createService(repository, sendRichMessage);
    return { repository, sendRichMessage, service, agenda, handler: reminderHandler(agenda) };
  }

  it('планирует ежедневную проверку в момент времени напоминания', async () => {
    const document = birthday();
    const repository = {
      getAll: vi.fn().mockResolvedValue([document]),
      getAgendaJobs: vi.fn().mockResolvedValue([]),
    };
    const { service, agenda } = createService(repository);

    await service.reconcileJobs();

    const job = agenda.create.mock.results[0].value;
    expect(job.repeatEvery).toHaveBeenCalledWith('0 9 * * *', { timezone: MSK });
  });

  it('отправляет поздравление с возрастом в день рождения и запоминает отправку', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-15T09:00:10Z'));
    const document = birthday();
    const { handler, repository, sendRichMessage } = createYearlyService(document);

    await handler(jobFor(document));

    expect(sendRichMessage).toHaveBeenCalledWith(-100, {
      markdown: '🎂 Сегодня день рождения: Мама — исполняется 64 года!',
    });
    expect(repository.update).toHaveBeenCalledWith(document._id!.toString(), {
      lastFiredAt: new Date('2026-05-15T09:00:10Z'),
    });
  });

  it('отправляет предуведомление за N дней и не трогает lastFiredAt', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-12T09:00:10Z'));
    const document = birthday({ remindDaysBefore: [1, 3] });
    const { handler, repository, sendRichMessage } = createYearlyService(document);

    await handler(jobFor(document));

    expect(sendRichMessage).toHaveBeenCalledWith(-100, {
      markdown: '🎂 Через 3 дня (15 мая) день рождения: Мама, исполнится 64 года',
    });
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('молчит в дни без события и без предуведомления', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-13T09:00:10Z'));
    const document = birthday({ remindDaysBefore: [1, 3] });
    const { handler, repository, sendRichMessage } = createYearlyService(document);

    await handler(jobFor(document));

    expect(sendRichMessage).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('отправляет текст обычного ежегодного напоминания как есть', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-02T09:00:10Z'));
    const document = birthday({
      kind: undefined,
      personName: undefined,
      birthYear: undefined,
      message: 'Годовщина свадьбы',
      date: '2020-07-02',
      remindDaysBefore: [7],
    });
    const { handler, sendRichMessage } = createYearlyService(document);

    await handler(jobFor(document));

    expect(sendRichMessage).toHaveBeenCalledWith(-100, { markdown: 'Годовщина свадьбы' });

    vi.setSystemTime(new Date('2026-06-25T09:00:10Z'));
    await handler(jobFor(document));
    expect(sendRichMessage).toHaveBeenLastCalledWith(-100, {
      markdown: '⏰ Через 7 дней (2 июля): Годовщина свадьбы',
    });
  });

  it('не повторяет поздравление, уже отправленное в день события', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-15T09:00:10Z'));
    const document = birthday({ lastFiredAt: new Date('2026-05-15T06:00:05Z') });
    const { handler, repository, sendRichMessage } = createYearlyService(document);

    await handler(jobFor(document));

    expect(sendRichMessage).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('переносит 29 февраля на 28-е в невисокосный год', async () => {
    vi.useFakeTimers();
    const document = birthday({ date: '2000-02-29', birthYear: undefined });
    const { handler, sendRichMessage } = createYearlyService(document);

    vi.setSystemTime(new Date('2027-02-27T09:00:10Z'));
    await handler(jobFor(document));
    vi.setSystemTime(new Date('2027-02-28T09:00:10Z'));
    await handler(jobFor(document));
    vi.setSystemTime(new Date('2028-02-28T09:00:10Z'));
    await handler(jobFor(document));
    vi.setSystemTime(new Date('2028-02-29T09:00:10Z'));
    await handler(jobFor(document));

    expect(sendRichMessage).toHaveBeenCalledTimes(2);
    expect(sendRichMessage).toHaveBeenNthCalledWith(1, -100, {
      markdown: '🎂 Сегодня день рождения: Мама!',
    });
    expect(sendRichMessage).toHaveBeenNthCalledWith(2, -100, {
      markdown: '🎂 Сегодня день рождения: Мама!',
    });
  });

  it('упоминает автора, если напоминание не тихое', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-15T09:00:10Z'));
    const document = birthday({ silent: false, creatorUsername: 'tester' });
    const { handler, sendRichMessage } = createYearlyService(document);

    await handler(jobFor(document));

    expect(sendRichMessage).toHaveBeenCalledWith(-100, {
      markdown: '@tester,\n\n🎂 Сегодня день рождения: Мама — исполняется 64 года!',
    });
  });

  it('догоняет пропущенный день рождения в течение 8 дней и называет дату события', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-17T10:00:00Z'));
    const document = birthday({ lastFiredAt: new Date('2025-05-15T06:00:05Z') });
    const repository = {
      getAll: vi.fn().mockResolvedValue([document]),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const sendRichMessage = vi.fn().mockResolvedValue({});
    const { service } = createService(repository, sendRichMessage);

    await service.catchUpMissed();

    expect(sendRichMessage).toHaveBeenCalledOnce();
    expect(sendRichMessage).toHaveBeenCalledWith(-100, {
      markdown: '🎂 15 мая день рождения: Мама — исполнилось 64 года!',
    });
    expect(repository.update).toHaveBeenCalledWith(document._id!.toString(), {
      lastFiredAt: new Date('2026-05-17T10:00:00Z'),
    });
  });

  it('в догоняющей отправке того же дня оставляет «Сегодня»', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-15T11:00:00Z'));
    const document = birthday({ lastFiredAt: new Date('2025-05-15T06:00:05Z') });
    const repository = {
      getAll: vi.fn().mockResolvedValue([document]),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const sendRichMessage = vi.fn().mockResolvedValue({});
    const { service } = createService(repository, sendRichMessage);

    await service.catchUpMissed();

    expect(sendRichMessage).toHaveBeenCalledWith(-100, {
      markdown: '🎂 Сегодня день рождения: Мама — исполняется 64 года!',
    });
  });

  it('не догоняет событие старше 8 дней и уже отправленное в этом году', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-24T10:00:00Z'));
    const document = birthday({ lastFiredAt: new Date('2025-05-15T06:00:05Z') });
    const sendRichMessage = vi.fn().mockResolvedValue({});
    const repository = { getAll: vi.fn().mockResolvedValue([document]), update: vi.fn() };
    const { service } = createService(repository, sendRichMessage);

    await service.catchUpMissed();
    expect(sendRichMessage).not.toHaveBeenCalled();

    vi.setSystemTime(new Date('2026-05-17T10:00:00Z'));
    document.lastFiredAt = new Date('2026-05-15T06:00:05Z');
    await service.catchUpMissed();
    expect(sendRichMessage).not.toHaveBeenCalled();
  });

  it('не даёт сменить тип напоминания при редактировании', async () => {
    const repository = { getById: vi.fn().mockResolvedValue(reminder(-100)) };
    const { service, agenda } = createService(repository);
    const id = new ObjectId().toString();

    await expect(
      service.updateReminder(id, -100, {
        ...dto,
        kind: 'birthday',
        frequency: 'yearly',
        date: '1962-05-15',
        personName: 'Мама',
      }),
    ).rejects.toThrow('Тип напоминания нельзя менять');
    expect(agenda.cancel).not.toHaveBeenCalled();
  });

  it('сохраняет поля дня рождения при создании', async () => {
    const repository = {
      create: vi
        .fn()
        .mockImplementation((doc: ReminderDocument) => ({ ...doc, _id: new ObjectId() })),
      delete: vi.fn(),
    };
    const { service } = createService(repository);
    const input: CreateReminderDto = {
      frequency: 'yearly',
      time: '09:00',
      date: '1962-05-15',
      kind: 'birthday',
      personName: 'Мама',
      birthYear: 1962,
      remindDaysBefore: [1, 3],
      timezone: MSK,
      silent: false,
    };

    await service.createReminder(-100, creator, input);

    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'birthday',
        message: 'Мама',
        personName: 'Мама',
        birthYear: 1962,
        date: '1962-05-15',
        remindDaysBefore: [1, 3],
      }),
    );
  });

  it('не хранит пустые поля обычного напоминания', async () => {
    const repository = {
      create: vi
        .fn()
        .mockImplementation((doc: ReminderDocument) => ({ ...doc, _id: new ObjectId() })),
      delete: vi.fn(),
    };
    const { service } = createService(repository);

    await service.createReminder(-100, creator, {
      ...dto,
      kind: 'regular',
      specificDays: undefined,
    });

    const document = repository.create.mock.calls[0][0];
    expect(document).not.toHaveProperty('kind');
    expect(document).not.toHaveProperty('date');
    expect(document).not.toHaveProperty('personName');
    expect(document).not.toHaveProperty('remindDaysBefore');
  });

  it('убирает сброшенные необязательные поля через $unset при обновлении', async () => {
    const document = birthday({ remindDaysBefore: [1] });
    const repository = {
      getById: vi.fn().mockResolvedValue(document),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const { service } = createService(repository);
    const id = document._id!.toString();

    await service.updateReminder(id, -100, {
      ...dto,
      frequency: 'yearly',
      date: '1962-05-15',
      kind: 'birthday',
      personName: 'Мама',
    });

    expect(repository.update).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        kind: 'birthday',
        personName: 'Мама',
        message: 'Мама',
        date: '1962-05-15',
      }),
      -100,
      ['birthYear', 'remindDaysBefore'],
    );
  });

  it('считает пустой массив предуведомлений сбросом и убирает его из документа', async () => {
    const document = birthday({ remindDaysBefore: [1] });
    const repository = {
      getById: vi.fn().mockResolvedValue(document),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const { service } = createService(repository);
    const id = document._id!.toString();

    await service.updateReminder(id, -100, {
      ...dto,
      frequency: 'yearly',
      date: '1962-05-15',
      kind: 'birthday',
      personName: 'Мама',
      remindDaysBefore: [],
    });

    const [, updateData, , unset] = repository.update.mock.calls[0];
    expect(updateData).not.toHaveProperty('remindDaysBefore');
    expect(unset).toContain('remindDaysBefore');
  });

  it('сбрасывает lastFiredAt при смене периодичности и хранит его при ежегодном→ежегодном', async () => {
    const document = birthday({ lastFiredAt: new Date('2026-05-15T06:00:05Z') });
    const repository = {
      getById: vi.fn().mockResolvedValue(document),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const { service } = createService(repository);
    const id = document._id!.toString();

    // ежегодное → ежедневное: прошлая отправка больше ничего не значит
    await service.updateReminder(id, -100, { ...dto, kind: 'birthday', personName: 'Мама' });

    let [, , , unset] = repository.update.mock.calls[0];
    expect(unset).toContain('lastFiredAt');

    // ежегодное → ежегодное (другая дата/время): отправку в этом году помним
    repository.update.mockClear();
    await service.updateReminder(id, -100, {
      ...dto,
      frequency: 'yearly',
      date: '1962-06-20',
      kind: 'birthday',
      personName: 'Мама',
    });

    [, , , unset] = repository.update.mock.calls[0];
    expect(unset).not.toContain('lastFiredAt');
  });
});

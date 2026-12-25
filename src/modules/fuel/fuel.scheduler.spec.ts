import { describe, expect, it, vi } from 'vitest';
import { GrammyError, InputFile } from 'grammy';
import { FuelScheduler } from './fuel.scheduler';
import { change, idA, idB, snapshot } from './fuel.fixtures';

vi.mock('../../shared/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const changedSnapshot = () =>
  snapshot({
    hasChanges: true,
    changes: [change({ fuelKey: '92_ecto', delta: 0.5, label: 'АИ-92 ЭКТО' })],
  });

const telegramError = (status: number, description = 'error', method = 'sendRichMessage') =>
  new GrammyError('error', { ok: false, error_code: status, description }, method, {});

const createHarness = (
  latest: unknown,
  subscribersSpec: Array<{
    chatId: number;
    lastSnapshotId: unknown;
    changesDisplayMode?: 'table' | 'image';
  }>,
  sendRichMessage?: ReturnType<typeof vi.fn>,
) => {
  const repository = { getLatest: vi.fn().mockResolvedValue(latest) };
  const subscribers = {
    getEnabled: vi.fn().mockResolvedValue(
      subscribersSpec.map((spec) => ({
        changesDisplayMode: 'table',
        ...spec,
        enabled: true,
        updatedAt: new Date(),
      })),
    ),
    markSeen: vi.fn().mockResolvedValue(undefined),
  };
  const agenda = {
    define: vi.fn(),
    cancel: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockReturnValue({
      repeatEvery: vi.fn(),
      save: vi.fn().mockResolvedValue(undefined),
    }),
  };
  const api = {
    sendRichMessage: sendRichMessage ?? vi.fn().mockResolvedValue({}),
    sendMessage: vi.fn().mockResolvedValue({}),
    sendPhoto: vi.fn().mockResolvedValue({}),
  };
  const cardService = { renderChanges: vi.fn().mockResolvedValue(Buffer.from('png')) };
  const scheduler = new FuelScheduler(
    agenda as never,
    repository as never,
    subscribers as never,
    { api } as never,
    cardService as never,
  );
  return { scheduler, repository, subscribers, api, agenda, cardService };
};

const subscriber = (
  chatId: number,
  lastSnapshotId: unknown = null,
  changesDisplayMode: 'table' | 'image' = 'table',
) => ({
  chatId,
  lastSnapshotId,
  changesDisplayMode,
});

describe('check', () => {
  it('не делает ничего без подписчиков', async () => {
    const { scheduler, subscribers } = createHarness(changedSnapshot(), []);
    await scheduler.check();
    expect(subscribers.markSeen).not.toHaveBeenCalled();
  });

  it('не делает ничего, когда все уже видели текущий снапшот', async () => {
    const { scheduler, subscribers, api } = createHarness(changedSnapshot(), [subscriber(1, idA)]);
    await scheduler.check();
    expect(subscribers.markSeen).not.toHaveBeenCalled();
    expect(api.sendRichMessage).not.toHaveBeenCalled();
  });

  it('отмечает снапшот просмотренным даже без изменений цен', async () => {
    const { scheduler, subscribers, api } = createHarness(snapshot(), [subscriber(1, null)]);
    await scheduler.check();
    expect(subscribers.markSeen).toHaveBeenCalledWith(1, idA);
    expect(api.sendRichMessage).not.toHaveBeenCalled();
  });

  it('отмечает просмотренным снапшот с одними пропажами и появлениями без отправки', async () => {
    const silent = snapshot({
      hasChanges: true,
      changes: [
        change({
          fuelKey: '92_ecto',
          kind: 'disappeared',
          oldPrice: 70.29,
          newPrice: null,
          delta: null,
        }),
        change({
          fuelKey: '95_ecto',
          kind: 'appeared',
          oldPrice: null,
          newPrice: 76.49,
          delta: null,
        }),
      ],
    });
    const { scheduler, subscribers, api, cardService } = createHarness(silent, [
      subscriber(1, null, 'image'),
    ]);
    await scheduler.check();
    expect(subscribers.markSeen).toHaveBeenCalledWith(1, idA);
    expect(api.sendRichMessage).not.toHaveBeenCalled();
    expect(api.sendPhoto).not.toHaveBeenCalled();
    expect(cardService.renderChanges).not.toHaveBeenCalled();
  });

  it('отправляет изменение тем, кто его ещё не видел', async () => {
    const { scheduler, subscribers, api } = createHarness(changedSnapshot(), [
      subscriber(1, idB),
      subscriber(2, idA),
    ]);
    await scheduler.check();
    expect(api.sendRichMessage).toHaveBeenCalledTimes(1);
    const [chatId, richMessage] = api.sendRichMessage.mock.calls[0];
    expect(chatId).toBe(1);
    expect(richMessage.html).toContain('Цены на топливо выросли');
    expect(subscribers.markSeen).toHaveBeenCalledTimes(1);
    expect(subscribers.markSeen).toHaveBeenCalledWith(1, idA);
  });

  it('отправляет image-подписчику карточку, а table-подписчику таблицу', async () => {
    const { scheduler, api, cardService } = createHarness(changedSnapshot(), [
      subscriber(1, null, 'image'),
      subscriber(2, null, 'table'),
    ]);

    await scheduler.check();

    expect(cardService.renderChanges).toHaveBeenCalledTimes(1);
    expect(api.sendPhoto).toHaveBeenCalledTimes(1);
    expect(api.sendPhoto.mock.calls[0][0]).toBe(1);
    expect(api.sendPhoto.mock.calls[0][1]).toBeInstanceOf(InputFile);
    expect(api.sendRichMessage).toHaveBeenCalledTimes(1);
    expect(api.sendRichMessage.mock.calls[0][0]).toBe(2);
  });

  it('рендерит одну карточку на снапшот для нескольких image-подписчиков', async () => {
    const { scheduler, api, cardService } = createHarness(changedSnapshot(), [
      subscriber(1, null, 'image'),
      subscriber(2, null, 'image'),
    ]);

    await scheduler.check();

    expect(cardService.renderChanges).toHaveBeenCalledTimes(1);
    expect(api.sendPhoto).toHaveBeenCalledTimes(2);
    expect(api.sendRichMessage).not.toHaveBeenCalled();
  });

  it('не рендерит карточку, если все подписчики выбрали таблицы', async () => {
    const { scheduler, cardService } = createHarness(changedSnapshot(), [subscriber(1)]);

    await scheduler.check();

    expect(cardService.renderChanges).not.toHaveBeenCalled();
  });

  it('при ошибке рендера отправляет image-подписчику текстовый fallback', async () => {
    const { scheduler, api, cardService } = createHarness(changedSnapshot(), [
      subscriber(1, null, 'image'),
    ]);
    cardService.renderChanges.mockRejectedValue(new Error('Chromium unavailable'));

    await scheduler.check();

    expect(api.sendPhoto).not.toHaveBeenCalled();
    expect(api.sendRichMessage).toHaveBeenCalledTimes(1);
  });

  it('при сетевой ошибке sendPhoto откатывает снапшот без текстового дубля', async () => {
    const { scheduler, subscribers, api } = createHarness(changedSnapshot(), [
      subscriber(1, idB, 'image'),
    ]);
    api.sendPhoto.mockRejectedValue(new Error('ECONNRESET'));

    await scheduler.check();

    expect(api.sendRichMessage).not.toHaveBeenCalled();
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(1, 1, idA);
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(2, 1, idB);
  });

  it('не откатывает резерв при отказе Telegram (чат недоступен насовсем)', async () => {
    const send = vi.fn().mockRejectedValueOnce(telegramError(403)).mockResolvedValueOnce({});
    const { scheduler, subscribers, api } = createHarness(
      changedSnapshot(),
      [subscriber(1, null), subscriber(2, null)],
      send,
    );
    await scheduler.check();
    expect(api.sendMessage).not.toHaveBeenCalled();
    expect(subscribers.markSeen).toHaveBeenCalledTimes(2);
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(1, 1, idA);
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(2, 2, idA);
  });

  it('откатывает резерв при бите HTML fallback-сообщения — это не отказ чата', async () => {
    const sendRich = vi
      .fn()
      // rich не принят 400 → уходим в fallback
      .mockRejectedValueOnce(telegramError(400));
    const sendMessage = vi
      .fn()
      .mockRejectedValueOnce(
        telegramError(400, "Bad Request: can't parse entities", 'sendMessage'),
      );
    const { scheduler, subscribers, api } = createHarness(
      changedSnapshot(),
      [subscriber(1, idB)],
      sendRich,
    );
    api.sendMessage = sendMessage;
    await scheduler.check();
    // резерв вернули — сбой будет виден в warn и повторится на следующей проверке
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(1, 1, idA);
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(2, 1, idB);
  });

  it('не откатывает резерв, когда fallback отклонил чат (400 не про HTML)', async () => {
    const sendRich = vi.fn().mockRejectedValueOnce(telegramError(400));
    const sendMessage = vi
      .fn()
      .mockRejectedValueOnce(telegramError(400, 'Bad Request: chat not found', 'sendMessage'));
    const { scheduler, subscribers, api } = createHarness(
      changedSnapshot(),
      [subscriber(1, idB)],
      sendRich,
    );
    api.sendMessage = sendMessage;
    await scheduler.check();
    expect(subscribers.markSeen).toHaveBeenCalledTimes(1);
  });

  it('при сетевом сбое возвращает снапшот в неполученные — ретрай в следующей проверке', async () => {
    const send = vi.fn().mockRejectedValue(new Error('ECONNRESET'));
    const { scheduler, subscribers } = createHarness(changedSnapshot(), [subscriber(1, idB)], send);
    await scheduler.check();
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(1, 1, idA);
    expect(subscribers.markSeen).toHaveBeenNthCalledWith(2, 1, idB);
  });

  it('не пускает вторую проверку параллельно первой', async () => {
    let resolveLatest!: (value: unknown) => void;
    const repository = {
      getLatest: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveLatest = resolve;
          }),
      ),
    };
    const subscribers = {
      getEnabled: vi.fn().mockResolvedValue([subscriber(1, null)]),
      markSeen: vi.fn().mockResolvedValue(undefined),
    };
    const api = { sendRichMessage: vi.fn().mockResolvedValue({}), sendMessage: vi.fn() };
    const scheduler = new FuelScheduler(
      { define: vi.fn() } as never,
      repository as never,
      subscribers as never,
      { api } as never,
      { renderChanges: vi.fn() } as never,
    );

    const first = scheduler.check();
    const second = scheduler.check();
    resolveLatest(changedSnapshot());
    await Promise.all([first, second]);
    expect(subscribers.getEnabled).toHaveBeenCalledTimes(1);
  });
});

describe('init', () => {
  it('планирует проверку и досылает пропущенное, не задерживая старт', async () => {
    const { scheduler, agenda, repository, subscribers } = createHarness(changedSnapshot(), [
      subscriber(1, null),
    ]);
    await scheduler.init();
    const job = agenda.create.mock.results[0].value;
    expect(agenda.cancel).toHaveBeenCalledWith({ name: 'fuel_price_check' });
    // ежечасная проверка в :10 по Москве — цены обновляются дважды в день
    expect(job.repeatEvery).toHaveBeenCalledWith('10 * * * *', { timezone: 'Europe/Moscow' });
    // стартовая досылка уходит без await: bootstrap ждёт только планирование джобы
    await vi.waitFor(() => {
      expect(subscribers.markSeen).toHaveBeenCalledWith(1, idA);
    });
    expect(repository.getLatest).toHaveBeenCalled();
  });
});

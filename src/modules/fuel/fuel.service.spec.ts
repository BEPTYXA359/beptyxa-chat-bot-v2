import { describe, expect, it, vi } from 'vitest';
import { FuelService, buildFuelPrices } from './fuel.service';
import { idA, snapshot } from './fuel.fixtures';
import { fuelChangeKey, type FuelSubscriberDocument } from './fuel.types';

const createService = (
  latest: unknown = snapshot(),
  document: Partial<FuelSubscriberDocument> | null = null,
) => {
  const repository = {
    getLatest: vi.fn().mockResolvedValue(latest),
    getLastDeltas: vi
      .fn()
      .mockResolvedValue(
        new Map([
          [
            fuelChangeKey('lukoil', '92_ecto'),
            { delta: 0.5, at: new Date('2026-12-19T06:00:00.000Z') },
          ],
        ]),
      ),
  };
  // мок хранит документ, как это делала бы коллекция: setEnabled меняет то, что вернёт getByChat
  const stored: Partial<FuelSubscriberDocument> | null = document;
  const subscribers = {
    getByChat: vi.fn().mockImplementation(async () => (stored ? { ...stored } : null)),
    upsert: vi.fn().mockImplementation(async (_chatId: number, patch: { enabled?: boolean }) => {
      if (stored) Object.assign(stored, patch);
    }),
  };
  const service = new FuelService(repository as never, subscribers as never);
  return { service, repository, subscribers };
};

describe('getPrices', () => {
  it('строит цены с последними дельтами и прячет ЕВРО', async () => {
    const { service, repository } = createService(
      snapshot({
        hasChanges: true,
        changes: [
          {
            network: 'lukoil',
            fuelKey: '92_ecto',
            label: 'АИ-92 ЭКТО',
            kind: 'price_changed',
            oldPrice: 69.79,
            newPrice: 70.29,
            delta: 0.5,
          },
          {
            network: 'lukoil',
            fuelKey: '92_euro',
            label: 'АИ-92 ЕВРО',
            kind: 'price_changed',
            oldPrice: 71,
            newPrice: 72,
            delta: 1,
          },
        ],
      }),
    );

    const prices = await service.getPrices();

    // видимые ключи по «сеть:топливо» уходят в поиск дельт
    expect(repository.getLastDeltas).toHaveBeenCalledWith(
      expect.arrayContaining(['lukoil:92_ecto', 'lukoil:gas', 'rosneft:92', 'tatneft:98']),
    );
    expect(prices?.networks[0].fuels.map((fuel) => fuel.fuelKey)).toEqual([
      '92_ecto',
      '95_ecto',
      'dt_ecto',
      'gas',
    ]);
    expect(prices?.networks[0].fuels[0].lastDelta).toMatchObject({ delta: 0.5 });
    // скрытое ЕВРО не попадает ни в изменения, ни в цены
    expect(prices?.changes.map((change) => change.fuelKey)).toEqual(['92_ecto']);
    expect(prices?.fetchedAt).toBeInstanceOf(Date);
    // дата последнего изменения Лукойла — для строки «Изменение»; у остальных сетей её нет
    expect(prices?.changeDates).toEqual({
      lukoil: new Date('2026-12-19T06:00:00.000Z'),
    });
  });

  it('возвращает null, когда парсер ещё не собирал цены', async () => {
    const { service } = createService(null);
    expect(await service.getPrices()).toBeNull();
  });
});

describe('buildFuelPrices', () => {
  it('переносит служебные поля снапшота как есть', () => {
    const prices = buildFuelPrices(
      snapshot({ failedNetworks: ['rosneft'], lastChangedAt: undefined }),
      new Map(),
    );
    expect(prices.failedNetworks).toEqual(['rosneft']);
    expect(prices.lastChangedAt).toBeNull();
    expect(prices.networks.map((network) => network.network)).toEqual([
      'lukoil',
      'rosneft',
      'tatneft',
    ]);
    expect(prices.changeDates).toEqual({});
  });

  it('берёт для сети свежайшую дату среди её топлив', () => {
    const prices = buildFuelPrices(
      snapshot(),
      new Map([
        [
          fuelChangeKey('lukoil', '92_ecto'),
          { delta: 0.5, at: new Date('2026-12-19T06:00:00.000Z') },
        ],
        [fuelChangeKey('lukoil', 'gas'), { delta: 1, at: new Date('2026-12-18T20:00:00.000Z') }],
        [
          fuelChangeKey('tatneft', '95'),
          { delta: -0.25, at: new Date('2026-12-17T09:00:00.000Z') },
        ],
      ]),
    );
    expect(prices.changeDates).toEqual({
      lukoil: new Date('2026-12-19T06:00:00.000Z'),
      tatneft: new Date('2026-12-17T09:00:00.000Z'),
    });
  });
});

describe('настройки топлива', () => {
  it('по умолчанию уведомления выключены, оба формата — таблицы', async () => {
    const { service } = createService(snapshot(), null);
    expect(await service.getSettings(-100)).toEqual({
      enabled: false,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'table',
    });
  });

  it('восстанавливает табличные режимы для старого документа', async () => {
    const { service } = createService(snapshot(), {
      chatId: -100,
      enabled: true,
      lastSnapshotId: idA,
      updatedAt: new Date(),
    });

    expect(await service.getSettings(-100)).toEqual({
      enabled: true,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'table',
    });
  });

  it('при включении фиксирует текущий снапшот как полученный', async () => {
    const { service, repository, subscribers } = createService(snapshot(), {
      chatId: -100,
      enabled: false,
      lastSnapshotId: null,
      updatedAt: new Date(),
    });
    const settings = await service.updateSettings(-100, { enabled: true });
    expect(repository.getLatest).toHaveBeenCalled();
    expect(subscribers.upsert).toHaveBeenCalledWith(-100, { enabled: true }, idA);
    expect(settings).toEqual({
      enabled: true,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'table',
    });
  });

  it('при включении без собранных цен запоминает null', async () => {
    const { service, subscribers } = createService(null);
    await service.updateSettings(-100, { enabled: true });
    expect(subscribers.upsert).toHaveBeenCalledWith(-100, { enabled: true }, null);
  });

  it('при выключении не смотрит в снапшоты', async () => {
    const { service, repository, subscribers } = createService(snapshot());
    await service.updateSettings(-100, { enabled: false });
    expect(repository.getLatest).not.toHaveBeenCalled();
    expect(subscribers.upsert).toHaveBeenCalledWith(-100, { enabled: false }, null);
  });

  it('обновляет формат цен независимо от подписки и формата уведомлений', async () => {
    const { service, repository, subscribers } = createService(snapshot(), {
      chatId: -100,
      enabled: true,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'image',
      lastSnapshotId: idA,
      updatedAt: new Date(),
    });

    const settings = await service.updateSettings(-100, { pricesDisplayMode: 'image' });

    expect(repository.getLatest).not.toHaveBeenCalled();
    expect(subscribers.upsert).toHaveBeenCalledWith(-100, { pricesDisplayMode: 'image' });
    expect(settings).toEqual({
      enabled: true,
      pricesDisplayMode: 'image',
      changesDisplayMode: 'image',
    });
  });

  it('обновляет формат уведомлений без снапшота и второго формата', async () => {
    const { service, repository, subscribers } = createService(snapshot(), {
      chatId: -100,
      enabled: false,
      pricesDisplayMode: 'image',
      changesDisplayMode: 'table',
      lastSnapshotId: null,
      updatedAt: new Date(),
    });

    const settings = await service.updateSettings(-100, { changesDisplayMode: 'image' });

    expect(repository.getLatest).not.toHaveBeenCalled();
    expect(subscribers.upsert).toHaveBeenCalledWith(-100, { changesDisplayMode: 'image' });
    expect(settings.pricesDisplayMode).toBe('image');
    expect(settings.changesDisplayMode).toBe('image');
    expect(settings.enabled).toBe(false);
  });

  it.each([
    { enabled: 'да' },
    { pricesDisplayMode: 'картинка' },
    { changesDisplayMode: 'картинка' },
  ])('отклоняет некорректный патч %j', async (patch) => {
    const { service } = createService();
    await expect(
      // @ts-expect-error проверяем рантайм-валидацию
      service.updateSettings(-100, patch),
    ).rejects.toThrow();
  });
});

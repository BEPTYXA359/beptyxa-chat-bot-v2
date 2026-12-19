import { describe, expect, it, vi } from 'vitest';
import { ObjectId } from 'mongodb';
import { FuelRepository } from './fuel.repository';
import { idA, idB, idC } from './fuel.fixtures';

vi.mock('../../shared/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const latestDoc = {
  _id: 'latest',
  snapshotId: idA,
  fetchedAt: new Date('2026-12-19T06:00:00.000Z'),
  lastChangedAt: new Date('2026-12-19T06:00:00.000Z'),
  failedNetworks: [],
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
      oldAvailability: 'available',
      newAvailability: 'available',
    },
  ],
  networks: {
    lukoil: {
      network: 'lukoil',
      networkName: 'Лукойл',
      trackedFuels: ['92_ecto', '92_euro'],
      resolved: {
        '92_ecto': {
          fuelKey: '92_ecto',
          label: 'АИ-92 ЭКТО',
          price: 70.29,
          stationId: '1777',
          stationNumber: '29334',
          availability: 'available',
        },
        '92_euro': null,
      },
    },
  },
};

const createRepository = (doc: unknown, snapshotDocs: unknown[]) => {
  const findOne = vi.fn().mockResolvedValue(doc);
  const createIndex = vi.fn().mockResolvedValue(undefined);
  const cursor = {
    sort: vi.fn(() => cursor),
    limit: vi.fn(() => cursor),
    async *[Symbol.asyncIterator]() {
      for (const item of snapshotDocs) yield item;
    },
  };
  const find = vi.fn().mockReturnValue(cursor);
  const db = {
    collection: (name: string) => (name === 'fuelLatest' ? { findOne } : { find, createIndex }),
  };
  return { repository: new FuelRepository(db as never), findOne, find, createIndex, cursor };
};

describe('ensureIndexes', () => {
  it('строит индекс под getLastDeltas на коллекции парсера', async () => {
    const { repository, createIndex } = createRepository(null, []);
    await repository.ensureIndexes();
    expect(createIndex).toHaveBeenCalledWith({ hasChanges: 1, fetchedAt: -1 });
  });
});

describe('getLatest', () => {
  it('читает снапшот парсера с его полевыми полями', async () => {
    const { repository } = createRepository(latestDoc, []);
    const latest = await repository.getLatest();
    expect(latest?.snapshotId).toBeInstanceOf(ObjectId);
    expect(latest?.fetchedAt).toBeInstanceOf(Date);
    expect(latest?.changes).toHaveLength(1);
    // лишние поля парсера (stationId, trackedFuels) схема отбрасывает, nullresolved сохраняется
    expect(latest?.networks.lukoil?.resolved['92_ecto']).toMatchObject({
      price: 70.29,
      stationNumber: '29334',
    });
    expect(latest?.networks.lukoil?.resolved['92_euro']).toBeNull();
  });

  it('возвращает null, когда парсер ещё ничего не сохранял', async () => {
    const { repository } = createRepository(null, []);
    expect(await repository.getLatest()).toBeNull();
  });

  it('возвращает null и предупреждает о битом документе', async () => {
    const { repository } = createRepository({ ...latestDoc, fetchedAt: 'не дата' }, []);
    expect(await repository.getLatest()).toBeNull();
  });
});

describe('getLastDeltas', () => {
  const historyDoc = (id: ObjectId, fetchedAt: string, changes: unknown[]): unknown => ({
    _id: id,
    fetchedAt: new Date(fetchedAt),
    hasChanges: true,
    changes,
  });

  it('берёт для каждого топлива самое свежее изменение', async () => {
    const docs = [
      historyDoc(idC, '2026-12-19T06:00:00Z', [
        {
          network: 'lukoil',
          fuelKey: '92_ecto',
          label: 'АИ-92 ЭКТО',
          kind: 'price_changed',
          delta: 0.5,
        },
        {
          network: 'lukoil',
          fuelKey: '95_ecto',
          label: 'АИ-95 ЭКТО',
          kind: 'availability_changed',
          delta: 0,
        },
        { network: 'tatneft', fuelKey: '98', label: 'АИ-98', kind: 'price_changed', delta: null },
      ]),
      historyDoc(idB, '2026-12-18T20:00:00Z', [
        {
          network: 'lukoil',
          fuelKey: '92_ecto',
          label: 'АИ-92 ЭКТО',
          kind: 'price_changed',
          delta: -0.1,
        },
        {
          network: 'lukoil',
          fuelKey: 'gas',
          label: 'Газ',
          kind: 'price_changed',
          delta: 1,
        },
      ]),
    ];
    const { repository, find, cursor } = createRepository(latestDoc, docs);

    const deltas = await repository.getLastDeltas(['lukoil:92_ecto', 'lukoil:gas', 'tatneft:98']);
    expect(find).toHaveBeenCalledWith(
      { hasChanges: true },
      { projection: { fetchedAt: 1, changes: 1 } },
    );
    // _id как вторичный ключ делает порядок детерминированным при равных fetchedAt
    expect(cursor.sort).toHaveBeenCalledWith({ fetchedAt: -1, _id: -1 });
    expect(deltas.get('lukoil:92_ecto')).toEqual({
      delta: 0.5,
      at: new Date('2026-12-19T06:00:00.000Z'),
    });
    // изменение наличия и price_changed без дельты — не ценовые изменения
    expect(deltas.has('lukoil:95_ecto')).toBe(false);
    expect(deltas.get('lukoil:gas')).toMatchObject({ delta: 1 });
    // цена не менялась ни разу — дельты нет
    expect(deltas.has('tatneft:98')).toBe(false);
  });
});

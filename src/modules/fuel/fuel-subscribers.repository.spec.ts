import { describe, expect, it, vi } from 'vitest';
import { FuelSubscribersRepository } from './fuel-subscribers.repository';
import { idA } from './fuel.fixtures';

const createRepository = () => {
  const updateOne = vi.fn().mockResolvedValue(undefined);
  const db = {
    collection: () => ({ updateOne }),
  };
  return { repository: new FuelSubscribersRepository(db as never), updateOne };
};

describe('FuelSubscribersRepository', () => {
  it('точечно обновляет формат, не меняя подписку и просмотренный снапшот', async () => {
    const { repository, updateOne } = createRepository();

    await repository.upsert(-100, { pricesDisplayMode: 'image' });

    expect(updateOne).toHaveBeenCalledWith(
      { chatId: -100 },
      {
        $set: { pricesDisplayMode: 'image', updatedAt: expect.any(Date) },
        $setOnInsert: { chatId: -100 },
      },
      { upsert: true },
    );
  });

  it('при переключении подписки сохраняет переданный просмотренный снапшот', async () => {
    const { repository, updateOne } = createRepository();

    await repository.upsert(-100, { enabled: true }, idA);

    expect(updateOne).toHaveBeenCalledWith(
      { chatId: -100 },
      {
        $set: { enabled: true, lastSnapshotId: idA, updatedAt: expect.any(Date) },
        $setOnInsert: { chatId: -100 },
      },
      { upsert: true },
    );
  });
});

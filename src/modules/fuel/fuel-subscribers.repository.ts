import type { Collection, Db, ObjectId } from 'mongodb';
import type { FuelSubscriberDocument, UpdateFuelSettings } from './fuel.types';

export class FuelSubscribersRepository {
  private readonly collection: Collection<FuelSubscriberDocument>;

  constructor(db: Db) {
    this.collection = db.collection<FuelSubscriberDocument>('fuelSubscribers');
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ chatId: 1 }, { unique: true });
  }

  getByChat(chatId: number): Promise<FuelSubscriberDocument | null> {
    return this.collection.findOne({ chatId });
  }

  getEnabled(): Promise<FuelSubscriberDocument[]> {
    return this.collection.find({ enabled: true }).toArray();
  }

  async upsert(
    chatId: number,
    patch: UpdateFuelSettings,
    seenSnapshotId?: ObjectId | null,
  ): Promise<void> {
    const set: Record<string, unknown> = { updatedAt: new Date() };
    for (const key of ['enabled', 'pricesDisplayMode', 'changesDisplayMode'] as const) {
      if (patch[key] !== undefined) set[key] = patch[key];
    }
    if (patch.enabled !== undefined) set.lastSnapshotId = seenSnapshotId ?? null;

    await this.collection.updateOne(
      { chatId },
      { $set: set, $setOnInsert: { chatId } },
      { upsert: true },
    );
  }

  async markSeen(chatId: number, snapshotId: ObjectId | null): Promise<void> {
    await this.collection.updateOne(
      { chatId },
      { $set: { lastSnapshotId: snapshotId, updatedAt: new Date() } },
    );
  }
}

import type { Collection, Db, ObjectId } from 'mongodb';
import type { FuelSubscriberDocument } from './fuel.types';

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

  /** seenSnapshotId — что чат уже получил; отключённой подписке он не нужен, там храним null */
  async setEnabled(
    chatId: number,
    enabled: boolean,
    seenSnapshotId: ObjectId | null,
  ): Promise<void> {
    await this.collection.updateOne(
      { chatId },
      {
        $set: { enabled, lastSnapshotId: seenSnapshotId, updatedAt: new Date() },
        $setOnInsert: { chatId },
      },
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

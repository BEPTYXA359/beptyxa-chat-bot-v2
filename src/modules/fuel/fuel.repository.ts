import type { Collection, Db, ObjectId } from 'mongodb';
import { logger } from '../../shared/logger';
import {
  fuelChangeKey,
  fuelHistorySchema,
  fuelLatestSchema,
  type FuelLastDelta,
  type FuelSnapshot,
} from './fuel.types';

const LATEST_COLLECTION = 'fuelLatest';
const SNAPSHOTS_COLLECTION = 'fuelSnapshots';
const LATEST_DOC_ID = 'latest';
/** Сколько снапшотов с изменениями просматриваем назад в поисках последней дельты */
const MAX_CHANGE_HISTORY = 1000;

interface LatestDoc {
  _id: string;
  snapshotId: ObjectId;
  fetchedAt: Date;
  lastChangedAt?: Date;
  failedNetworks: string[];
  hasChanges: boolean;
  changes: unknown[];
  networks: Record<string, unknown>;
}

interface SnapshotDoc {
  _id?: ObjectId;
  fetchedAt: Date;
  hasChanges: boolean;
  changes: unknown[];
}

export class FuelRepository {
  private readonly latest: Collection<LatestDoc>;
  private readonly snapshots: Collection<SnapshotDoc>;

  constructor(db: Db) {
    this.latest = db.collection<LatestDoc>(LATEST_COLLECTION);
    this.snapshots = db.collection<SnapshotDoc>(SNAPSHOTS_COLLECTION);
  }

  /**
   * Индекс под getLastDeltas. fuelSnapshots пишет парсер, но бот единственный читатель
   * истории — индекс безопасно создаём со своей стороны
   */
  async ensureIndexes(): Promise<void> {
    await this.snapshots.createIndex({ hasChanges: 1, fetchedAt: -1 });
  }

  /** Актуальное состояние из парсера; null — парсер ещё ничего не сохранил или документ битый */
  async getLatest(): Promise<FuelSnapshot | null> {
    const document = await this.latest.findOne({ _id: LATEST_DOC_ID });
    const parsed = fuelLatestSchema.safeParse(document);
    if (!parsed.success) {
      if (document) {
        logger.warn(
          { error: parsed.error.issues },
          'Документ fuelLatest не соответствует схеме парсера',
        );
      }
      return null;
    }
    return parsed.data;
  }

  /**
   * Последнее изменение цены по каждому топливу из keys. Идём по снапшотам с изменениями
   * от свежих к старым и останавливаемся, когда у каждого топлива нашлась своя дельта.
   */
  async getLastDeltas(keys: Iterable<string>): Promise<Map<string, FuelLastDelta>> {
    const remaining = new Set(keys);
    const deltas = new Map<string, FuelLastDelta>();
    if (remaining.size === 0) return deltas;

    const cursor = this.snapshots
      .find({ hasChanges: true }, { projection: { fetchedAt: 1, changes: 1 } })
      // _id как вторичный ключ: при равных fetchedAt старшие ObjectId — более поздние вставки
      .sort({ fetchedAt: -1, _id: -1 })
      .limit(MAX_CHANGE_HISTORY);
    for await (const document of cursor) {
      const parsed = fuelHistorySchema.safeParse(document);
      if (!parsed.success) continue;
      for (const change of parsed.data.changes) {
        if (change.kind !== 'price_changed' || change.delta == null) continue;
        // delete отвечает, было ли топливо ещё без дельты: старые изменения уже не записываем
        if (!remaining.delete(fuelChangeKey(change.network, change.fuelKey))) continue;
        deltas.set(fuelChangeKey(change.network, change.fuelKey), {
          delta: change.delta,
          at: parsed.data.fetchedAt,
        });
      }
      if (remaining.size === 0) break;
    }
    return deltas;
  }
}

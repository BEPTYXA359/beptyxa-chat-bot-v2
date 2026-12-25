import type { ObjectId } from 'mongodb';
import {
  DEFAULT_FUEL_SETTINGS,
  fuelChangeKey,
  fuelSettingsSchema,
  isFuelVisible,
  updateFuelSettingsSchema,
  type FuelLastDelta,
  type FuelPrices,
  type FuelSettings,
  type FuelSnapshot,
  type UpdateFuelSettings,
} from './fuel.types';
import type { FuelRepository } from './fuel.repository';
import type { FuelSubscribersRepository } from './fuel-subscribers.repository';

/** Топливо, которое показываем и у которого есть цена, — ключи «сеть:топливо» */
const visibleFuelKeys = (snapshot: FuelSnapshot): string[] => {
  const keys: string[] = [];
  for (const [network, networkSnapshot] of Object.entries(snapshot.networks)) {
    for (const [fuelKey, resolved] of Object.entries(networkSnapshot.resolved)) {
      if (resolved && isFuelVisible(network, fuelKey)) keys.push(fuelChangeKey(network, fuelKey));
    }
  }
  return keys;
};

export function buildFuelPrices(
  snapshot: FuelSnapshot,
  lastDeltas: ReadonlyMap<string, FuelLastDelta>,
): FuelPrices {
  // дата последнего изменения по сети = свежайшая дельта среди её топлив
  const changeDates: Record<string, Date> = {};
  for (const [key, lastDelta] of lastDeltas) {
    const network = key.slice(0, key.indexOf(':'));
    const current = changeDates[network];
    if (!current || lastDelta.at > current) changeDates[network] = lastDelta.at;
  }

  const networks = Object.entries(snapshot.networks).map(([network, networkSnapshot]) => ({
    network,
    name: networkSnapshot.networkName,
    fuels: Object.entries(networkSnapshot.resolved).flatMap(([fuelKey, resolved]) => {
      if (!resolved || !isFuelVisible(network, fuelKey)) return [];
      const key = fuelChangeKey(network, fuelKey);
      return [
        {
          fuelKey,
          label: resolved.label,
          price: resolved.price,
          stationNumber: resolved.stationNumber ?? null,
          availability: resolved.availability ?? null,
          discountPrice: resolved.discountPrice ?? null,
          stale: resolved.stale ?? false,
          lastDelta: lastDeltas.get(key) ?? null,
        },
      ];
    }),
  }));

  return {
    fetchedAt: snapshot.fetchedAt,
    lastChangedAt: snapshot.lastChangedAt ?? null,
    failedNetworks: snapshot.failedNetworks,
    changes: snapshot.changes.filter((change) => isFuelVisible(change.network, change.fuelKey)),
    networks,
    changeDates,
  };
}

export class FuelService {
  constructor(
    private readonly repository: FuelRepository,
    private readonly subscribers: FuelSubscribersRepository,
  ) {}

  /** null — парсер ещё не сохранил ни одного снапшота */
  async getPrices(): Promise<FuelPrices | null> {
    const latest = await this.repository.getLatest();
    if (!latest) return null;
    const lastDeltas = await this.repository.getLastDeltas(visibleFuelKeys(latest));
    return buildFuelPrices(latest, lastDeltas);
  }

  async getSettings(chatId: number): Promise<FuelSettings> {
    const document = await this.subscribers.getByChat(chatId);
    return fuelSettingsSchema.parse({ ...DEFAULT_FUEL_SETTINGS, ...document });
  }

  /**
   * При включении текущий снапшот фиксируется как уже полученный: изменение, которое случилось
   * до подписки (или пока подписка была выключена), повторно не присылается
   */
  async updateSettings(chatId: number, patch: UpdateFuelSettings): Promise<FuelSettings> {
    const validPatch = updateFuelSettingsSchema.parse(patch);
    let seenSnapshotId: ObjectId | null | undefined;
    if (validPatch.enabled !== undefined) {
      seenSnapshotId = validPatch.enabled
        ? ((await this.repository.getLatest())?.snapshotId ?? null)
        : null;
    }
    if (seenSnapshotId === undefined) {
      await this.subscribers.upsert(chatId, validPatch);
    } else {
      await this.subscribers.upsert(chatId, validPatch, seenSnapshotId);
    }
    return this.getSettings(chatId);
  }
}

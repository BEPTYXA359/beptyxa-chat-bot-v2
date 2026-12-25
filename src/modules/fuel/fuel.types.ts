import { ObjectId } from 'mongodb';
import { z } from 'zod';

/**
 * Контракт парсера fuel-prices: он пишет fuelLatest (один документ с _id: "latest")
 * и fuelSnapshots (история прогонов) в общую базу. Поля, которых бот не показывает
 * (станции, id станции), схема отбрасывает.
 */

const availabilitySchema = z.enum(['available', 'low']);

const resolvedPriceSchema = z.object({
  fuelKey: z.string(),
  label: z.string(),
  price: z.number(),
  stationNumber: z.string().nullish(),
  availability: availabilitySchema.nullish(),
  discountPrice: z.number().nullish(),
  /** true — топливо временно не найдено, показана последняя известная цена */
  stale: z.boolean().optional(),
});

const networkSnapshotSchema = z.object({
  network: z.string(),
  networkName: z.string(),
  /** Ключи в порядке каталога парсера; null — топливо не найдено ни на одной АЗС цепочки */
  resolved: z.record(z.string(), resolvedPriceSchema.nullable()).default({}),
});

const changeSchema = z.object({
  network: z.string(),
  fuelKey: z.string(),
  label: z.string(),
  kind: z.enum(['price_changed', 'appeared', 'disappeared', 'availability_changed']),
  oldPrice: z.number().nullish(),
  newPrice: z.number().nullish(),
  delta: z.number().nullish(),
  oldAvailability: availabilitySchema.nullish(),
  newAvailability: availabilitySchema.nullish(),
});

export const fuelLatestSchema = z.object({
  snapshotId: z.instanceof(ObjectId),
  fetchedAt: z.coerce.date(),
  lastChangedAt: z.coerce.date().optional(),
  failedNetworks: z.array(z.string()).default([]),
  hasChanges: z.boolean().default(false),
  changes: z.array(changeSchema).default([]),
  networks: z.record(z.string(), networkSnapshotSchema).default({}),
});

/** Документ fuelSnapshots: для истории изменения цен нужны только время и дельты */
export const fuelHistorySchema = fuelLatestSchema.pick({ fetchedAt: true, changes: true });

export const fuelDisplayModeSchema = z.enum(['table', 'image']);

export const fuelSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  pricesDisplayMode: fuelDisplayModeSchema.default('table'),
  changesDisplayMode: fuelDisplayModeSchema.default('table'),
});

export const updateFuelSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    pricesDisplayMode: fuelDisplayModeSchema.optional(),
    changesDisplayMode: fuelDisplayModeSchema.optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: 'Укажите хотя бы одну настройку',
  });

export type FuelAvailability = z.infer<typeof availabilitySchema>;
export type FuelDisplayMode = z.infer<typeof fuelDisplayModeSchema>;
export type FuelChangeKind = z.infer<typeof changeSchema>['kind'];
export type FuelResolvedPrice = z.infer<typeof resolvedPriceSchema>;
export type FuelChange = z.infer<typeof changeSchema>;
export type FuelSnapshot = z.infer<typeof fuelLatestSchema>;
export type FuelSettings = z.infer<typeof fuelSettingsSchema>;
export type UpdateFuelSettings = z.infer<typeof updateFuelSettingsSchema>;

export const DEFAULT_FUEL_SETTINGS: FuelSettings = {
  enabled: false,
  pricesDisplayMode: 'table',
  changesDisplayMode: 'table',
};

/** Что не показываем: в Лукойле пока только ЭКТО и газ, ЕВРО скрыто */
const HIDDEN_FUEL_KEYS: Readonly<Record<string, readonly string[]>> = {
  lukoil: ['92_euro', '95_euro', '100_euro', 'dt_euro'],
};

export const isFuelVisible = (network: string, fuelKey: string): boolean =>
  !HIDDEN_FUEL_KEYS[network]?.includes(fuelKey);

export const fuelChangeKey = (network: string, fuelKey: string): string => `${network}:${fuelKey}`;

export interface FuelSubscriberDocument extends Omit<
  FuelSettings,
  'pricesDisplayMode' | 'changesDisplayMode'
> {
  pricesDisplayMode?: FuelDisplayMode;
  changesDisplayMode?: FuelDisplayMode;
  _id?: ObjectId;
  chatId: number;
  /** Снапшот, который чат уже получил или должен был получить; null — ещё не видел ни одного */
  lastSnapshotId: ObjectId | null;
  updatedAt: Date;
}

/** Последнее изменение цены топлива: на сколько и в каком снапшоте замечено */
export interface FuelLastDelta {
  delta: number;
  at: Date;
}

export interface FuelPriceRow {
  fuelKey: string;
  label: string;
  price: number;
  stationNumber: string | null;
  availability: FuelAvailability | null;
  discountPrice: number | null;
  stale: boolean;
  lastDelta: FuelLastDelta | null;
}

export interface FuelNetworkPrices {
  network: string;
  name: string;
  fuels: FuelPriceRow[];
}

/** Актуальные цены всех сетей без скрытого топлива */
export interface FuelPrices {
  fetchedAt: Date;
  lastChangedAt: Date | null;
  failedNetworks: string[];
  /** Изменения последнего снапшота без скрытого топлива */
  changes: FuelChange[];
  networks: FuelNetworkPrices[];
  /** Дата последнего изменения цен по каждой сети — для строки «Изменение» таблицы */
  changeDates: Record<string, Date>;
}

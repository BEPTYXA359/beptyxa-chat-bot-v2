import { ObjectId } from 'mongodb';
import type { FuelAvailability, FuelChange, FuelResolvedPrice, FuelSnapshot } from './fuel.types';

export const idA = new ObjectId('aaaaaaaaaaaaaaaaaaaaaaaa');
export const idB = new ObjectId('bbbbbbbbbbbbbbbbbbbbbbbb');
export const idC = new ObjectId('cccccccccccccccccccccccc');

/** Человеческие метки как в каталоге парсера */
const FUEL_LABELS: Readonly<Record<string, string>> = {
  '92_ecto': 'АИ-92 ЭКТО',
  '92_euro': 'АИ-92 ЕВРО',
  '95_ecto': 'АИ-95 ЭКТО',
  '95_euro': 'АИ-95 ЕВРО',
  '100_ecto': 'АИ-100 ЭКТО',
  '100_euro': 'АИ-100 ЕВРО',
  dt_ecto: 'ДТ ЭКТО',
  dt_euro: 'ДТ ЕВРО',
  '92': 'АИ-92',
  '95': 'АИ-95',
  '98': 'АИ-98',
  '100': 'АИ-100',
  dt: 'ДТ',
  gas: 'Газ',
};

export const fuelLabel = (fuelKey: string): string => FUEL_LABELS[fuelKey] ?? fuelKey;

export const resolved = (
  fuelKey: string,
  price: number,
  availability: FuelAvailability = 'available',
): FuelResolvedPrice => ({
  fuelKey,
  label: fuelLabel(fuelKey),
  price,
  stationNumber: '29334',
  availability,
});

/** Сеть без марок (Роснефть/Татнефть): 92, 95, dt, опционально gas/98 */
export const plainNetwork = (
  network: string,
  name: string,
  prices: { key: string; price: number; availability?: FuelAvailability }[],
): {
  network: string;
  networkName: string;
  resolved: Record<string, FuelResolvedPrice | null>;
} => ({
  network,
  networkName: name,
  resolved: Object.fromEntries(
    prices.map((p) => [p.key, resolved(p.key, p.price, p.availability)]),
  ),
});

/** У Лукойла в реальных данных есть ДТ ЕВРО, но по требованию ЕВРО скрыто — цены под null */
export const lukoilNetwork = (): {
  network: string;
  networkName: string;
  resolved: Record<string, FuelResolvedPrice | null>;
} => ({
  network: 'lukoil',
  networkName: 'Лукойл',
  resolved: {
    '92_ecto': resolved('92_ecto', 70.29),
    '92_euro': null,
    '95_ecto': resolved('95_ecto', 76.49, 'low'),
    '95_euro': null,
    '100_ecto': null,
    '100_euro': null,
    dt_ecto: resolved('dt_ecto', 88.68),
    dt_euro: null,
    gas: resolved('gas', 40.49, 'low'),
  },
});

export const snapshot = (overrides: Partial<FuelSnapshot> = {}): FuelSnapshot => ({
  snapshotId: idA,
  fetchedAt: new Date('2026-12-19T06:00:00.000Z'),
  lastChangedAt: new Date('2026-12-19T06:00:00.000Z'),
  failedNetworks: [],
  hasChanges: false,
  changes: [],
  networks: {
    lukoil: lukoilNetwork(),
    rosneft: plainNetwork('rosneft', 'Роснефть', [
      { key: '92', price: 68.8 },
      { key: '95', price: 74.1 },
      { key: '100', price: 103.4 },
      { key: 'dt', price: 87.5 },
      { key: 'gas', price: 43.2 },
    ]),
    tatneft: plainNetwork('tatneft', 'Татнефть', [
      { key: '92', price: 69.35 },
      { key: '95', price: 74.75 },
      { key: '98', price: 104.25 },
      { key: 'dt', price: 87.85 },
    ]),
  },
  ...overrides,
});

export const change = (
  overrides: Partial<FuelChange> & Pick<FuelChange, 'fuelKey' | 'delta'>,
): FuelChange => ({
  network: 'lukoil',
  label: fuelLabel(overrides.fuelKey),
  kind: 'price_changed',
  oldPrice: 69.79,
  newPrice: 70.29,
  oldAvailability: 'available',
  newAvailability: 'available',
  ...overrides,
});

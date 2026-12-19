import { getTzParts, MSK_TIMEZONE } from '../../shared/utils/timezone.util';
import { fuelChangeKey, type FuelChange, type FuelPrices } from './fuel.types';

export interface FuelFormattedMessage {
  richHtml: string;
  fallbackHtml: string[];
}

const escapeHtml = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** 70.29 → «70,29»: без Intl, чтобы вид не зависел от локали сборки */
const formatPrice = (value: number): string => value.toFixed(2).replace('.', ',');

const formatPriceOrDash = (value: number | null | undefined): string =>
  value == null ? '—' : formatPrice(value);

/** +0,50 / −0,25 */
const formatDelta = (delta: number): string =>
  `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${formatPrice(Math.abs(delta))}`;

const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

/** 19 декабря, 09:00 — по Москве: в ней живёт и расписание парсера */
export const formatFuelDate = (date: Date): string => {
  const parts = getTzParts(date, MSK_TIMEZONE);
  const time = `${String(parts.h).padStart(2, '0')}:${String(parts.mi).padStart(2, '0')}`;
  return `${parts.d} ${MONTHS[parts.m - 1]}, ${time}`;
};

/** 19.12 — дата последнего изменения цены сети, по Москве */
const formatDeltaDate = (date: Date): string => {
  const parts = getTzParts(date, MSK_TIMEZONE);
  return `${String(parts.d).padStart(2, '0')}.${String(parts.m).padStart(2, '0')}`;
};

const TITLE = '⛽ Цены на топливо';

/** Строки сводной таблицы в порядке видов топлива; неизвестные ключи уходят в конец */
const ROW_ORDER = ['92', '95', '98', '100', 'dt', 'gas'];
const ROW_LABELS: Readonly<Record<string, string>> = {
  '92': 'АИ-92',
  '95': 'АИ-95',
  '98': 'АИ-98',
  '100': 'АИ-100',
  dt: 'ДТ',
  gas: 'Газ',
};

/** 92_ecto → вид «92»: марку не выносим в колонки, у Лукойла показываем ЭКТО */
const fuelRowKey = (fuelKey: string): string => {
  const separator = fuelKey.lastIndexOf('_');
  return separator === -1 ? fuelKey : fuelKey.slice(0, separator);
};

export interface FuelSummaryCell {
  price: number;
  /** Изменение в последнем снапшоте; null — цена не менялась */
  delta: number | null;
}

export interface FuelSummaryRow {
  key: string;
  label: string;
  /** Ячейки стоят по индексам колонок; undefined — сеть не отслеживает этот вид */
  cells: Array<FuelSummaryCell | undefined>;
}

export interface FuelSummary {
  columns: Array<{ key: string; title: string }>;
  rows: FuelSummaryRow[];
}

/** Таблица «вид топлива × сеть»: одинаковые виды разных сетей встают в одну строку */
export const buildFuelSummary = (prices: FuelPrices): FuelSummary => {
  const latestDeltas = new Map<string, number>();
  for (const change of prices.changes) {
    if (change.kind === 'price_changed' && change.delta != null) {
      latestDeltas.set(fuelChangeKey(change.network, change.fuelKey), change.delta);
    }
  }

  const columns: FuelSummary['columns'] = [];
  const rows = new Map<string, { order: number; label: string; cells: FuelSummaryRow['cells'] }>();

  for (const network of prices.networks) {
    if (network.fuels.length === 0) continue;
    // одна колонка на сеть
    const columnIndex = columns.length;
    columns.push({ key: network.network, title: network.name });

    for (const fuel of network.fuels) {
      const row = fuelRowKey(fuel.fuelKey);
      const knownIndex = ROW_ORDER.indexOf(row);
      const entry = rows.get(row) ?? {
        order: knownIndex === -1 ? ROW_ORDER.length : knownIndex,
        label: ROW_LABELS[row] ?? fuel.label,
        cells: [],
      };
      entry.cells[columnIndex] = {
        price: fuel.price,
        delta: latestDeltas.get(fuelChangeKey(network.network, fuel.fuelKey)) ?? null,
      };
      rows.set(row, entry);
    }
  }

  return {
    columns,
    // Array.prototype.sort стабилен: неизвестные виды сохраняют порядок появления
    rows: [...rows.entries()]
      .sort((a, b) => a[1].order - b[1].order)
      .map(([key, row]) => ({
        key,
        label: row.label,
        // разреженный массив превращаем в плотный: иначе дыры сдвинут колонки
        cells: columns.map((_, index) => row.cells[index]),
      })),
  };
};

/** Дельта последнего обновления надстрочной цифрой у цены */
const priceWithDelta = (cell: FuelSummaryCell): string =>
  `${formatPrice(cell.price)}${cell.delta == null ? '' : `<sup>${formatDelta(cell.delta)}</sup>`}`;

const priceWithDeltaText = (cell: FuelSummaryCell): string =>
  `${formatPrice(cell.price)}${cell.delta == null ? '' : ` ${formatDelta(cell.delta)}`}`;

/** Таблица текущих цен по всем сетям — ответ на команду «топливо» */
export function formatFuelPrices(prices: FuelPrices): FuelFormattedMessage {
  const summary = buildFuelSummary(prices);
  const updated = `Обновлено ${formatFuelDate(prices.fetchedAt)} МСК`;

  if (summary.rows.length === 0) {
    return {
      richHtml: `<h2>${TITLE}</h2><p>Пока нет цен</p><p>${updated}</p>`,
      fallbackHtml: [`<b>${TITLE}</b>\nПока нет цен\n${updated}`],
    };
  }

  const header = ['Топливо', ...summary.columns.map((column) => column.title)];
  // нижний ряд таблицы: когда сеть последней меняла цены
  const changeDates = summary.columns.map((column) => prices.changeDates[column.key]);
  const changeRow = [
    'Изменение',
    ...changeDates.map((date) => (date ? formatDeltaDate(date) : '—')),
  ];
  const textLines = summary.rows.map((row) => [
    row.label,
    ...row.cells.map((cell) => (cell == null ? '—' : priceWithDeltaText(cell))),
  ]);
  const widths = header.map((cell, index) =>
    Math.max(cell.length, ...textLines.map((line) => line[index].length), changeRow[index].length),
  );
  // последнюю колонку не дополняем пробелами — иначе в <pre> останется хвост
  const table = [header, ...textLines, changeRow]
    .map((line) =>
      line
        .map((cell, index) => (index === line.length - 1 ? cell : cell.padEnd(widths[index])))
        .join('  '),
    )
    .join('\n');

  const changeRowHtml = `<tr><td>Изменение</td>${summary.columns
    .map((column) => {
      const date = prices.changeDates[column.key];
      return `<td align="center">${date ? formatDeltaDate(date) : '—'}</td>`;
    })
    .join('')}</tr>`;

  const richTable = `<table bordered><tr>${header
    .map((cell) => `<th>${escapeHtml(cell)}</th>`)
    .join('')}</tr>${summary.rows
    .map(
      (row) =>
        `<tr><td>${escapeHtml(row.label)}</td>${row.cells
          .map((cell) => `<td align="center">${cell == null ? '—' : priceWithDelta(cell)}</td>`)
          .join('')}</tr>`,
    )
    .join('')}${changeRowHtml}</table>`;

  return {
    richHtml: [`<h2>${TITLE}</h2>`, richTable, `<p>${updated}</p>`].join(''),
    fallbackHtml: [`<b>${TITLE}</b>\n<pre>${escapeHtml(table)}</pre>\n${updated}`],
  };
}

const AVAILABILITY_LABELS: Readonly<Record<string, string>> = {
  available: 'в наличии',
  low: 'мало',
};

const availabilityLabel = (value: string | null | undefined): string =>
  (value && AVAILABILITY_LABELS[value]) || '—';

/** Было, стало и что именно поменялось */
const describeChange = (change: FuelChange): { before: string; after: string; delta: string } => {
  switch (change.kind) {
    case 'appeared':
      return { before: '—', after: formatPriceOrDash(change.newPrice), delta: 'появилось' };
    case 'disappeared':
      return { before: formatPriceOrDash(change.oldPrice), after: '—', delta: 'пропало' };
    case 'availability_changed':
      return {
        before: formatPriceOrDash(change.oldPrice),
        after: formatPriceOrDash(change.newPrice),
        delta: `наличие: ${availabilityLabel(change.oldAvailability)} → ${availabilityLabel(change.newAvailability)}`,
      };
    default:
      return {
        before: formatPriceOrDash(change.oldPrice),
        after: formatPriceOrDash(change.newPrice),
        delta: change.delta == null ? '' : formatDelta(change.delta),
      };
  }
};

const changeTitle = (changes: FuelChange[]): string => {
  const priceDeltas = changes.flatMap((change) =>
    change.kind === 'price_changed' && change.delta != null ? [change.delta] : [],
  );
  const only = (predicate: (delta: number) => boolean): boolean =>
    priceDeltas.length > 0 && priceDeltas.every(predicate);
  if (only((delta) => delta > 0)) return 'Цены на топливо выросли';
  if (only((delta) => delta < 0)) return 'Цены на топливо снизились';
  return 'Цены на топливо изменились';
};

/** Уведомление подписчикам: только то, что изменилось; null — видимых изменений нет */
export function formatFuelChanges(prices: FuelPrices): FuelFormattedMessage | null {
  if (prices.changes.length === 0) return null;

  const changesByNetwork = new Map<string, FuelChange[]>();
  for (const change of prices.changes) {
    changesByNetwork.set(change.network, [...(changesByNetwork.get(change.network) ?? []), change]);
  }
  const networkName = (network: string): string =>
    prices.networks.find((item) => item.network === network)?.name ?? network;

  const title = `⛽ ${changeTitle(prices.changes)}`;
  const richParts = [`<h2>${title}</h2>`];
  const fallbackLines = [`<b>${title}</b>`];
  for (const [network, changes] of changesByNetwork) {
    const name = escapeHtml(networkName(network));
    const described = changes.map((change) => ({
      label: escapeHtml(change.label),
      ...describeChange(change),
    }));
    richParts.push(
      `<h3>${name}</h3>`,
      `<table bordered><tr><th>Топливо</th><th>Было</th><th>Стало</th><th>Δ</th></tr>${described
        .map(
          (change) =>
            `<tr><td>${change.label}</td><td>${change.before}</td><td>${change.after}</td><td><b>${change.delta}</b></td></tr>`,
        )
        .join('')}</table>`,
    );
    fallbackLines.push(
      `<b>${name}</b>`,
      ...described.map(
        (change) => `${change.label}: ${change.before} → ${change.after} (${change.delta})`,
      ),
    );
  }
  const footer = `${formatFuelDate(prices.fetchedAt)} МСК · отключить уведомления — Mini App → Топливо`;
  richParts.push(`<p>${footer}</p>`);
  fallbackLines.push(footer);

  return { richHtml: richParts.join(''), fallbackHtml: [fallbackLines.join('\n')] };
}

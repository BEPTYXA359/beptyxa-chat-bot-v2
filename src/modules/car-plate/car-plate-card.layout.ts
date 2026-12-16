import type { CarPlateDocument } from './car-plate.types';

/** Что уходит в карточку — остальное из документа номера не показывается */
export type PlateCardData = Pick<CarPlateDocument, 'plate' | 'name'>;

/**
 * Максимум карточек в одной колонке: длиннее картинка становится «слишком длинной» и расходится
 * на колонки. Выбор юзера по превью (2026-12-16): шесть — нормально, «вниз строк можно больше».
 */
export const MAX_ROWS_PER_COLUMN = 8;
/** Максимум колонок на одной картинке — что не влезло, уходит следующей */
export const MAX_COLUMNS_PER_SHEET = 6;

/**
 * Колонки одной картинки: номера идут сверху вниз, затем в следующей колонке.
 * Колонки одной длины, а когда поровну не делится — первой достаётся длинная (9 → 5+4, 19 → 7+6+6).
 */
export const splitIntoColumns = <TItem>(items: TItem[]): TItem[][] => {
  const count = Math.min(items.length, MAX_ROWS_PER_COLUMN * MAX_COLUMNS_PER_SHEET);
  if (count === 0) return [];

  const columnCount = Math.ceil(count / MAX_ROWS_PER_COLUMN);
  const shortSize = Math.floor(count / columnCount);
  const longColumns = count % columnCount;

  const columns: TItem[][] = [];
  let start = 0;
  for (let index = 0; index < columnCount; index += 1) {
    const size = shortSize + (index < longColumns ? 1 : 0);
    columns.push(items.slice(start, start + size));
    start += size;
  }
  return columns;
};

/** Делит номера на картинки: по MAX_COLUMNS_PER_SHEET колонок, внутри каждой — равномерные колонки */
export const splitIntoSheets = <TItem>(items: TItem[]): TItem[][][] => {
  const pageSize = MAX_ROWS_PER_COLUMN * MAX_COLUMNS_PER_SHEET;
  const sheets: TItem[][][] = [];
  for (let offset = 0; offset < items.length; offset += pageSize) {
    sheets.push(splitIntoColumns(items.slice(offset, offset + pageSize)));
  }
  return sheets;
};

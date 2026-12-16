import { describe, expect, it } from 'vitest';
import {
  MAX_COLUMNS_PER_SHEET,
  MAX_ROWS_PER_COLUMN,
  splitIntoColumns,
  splitIntoSheets,
} from './car-plate-card.layout';

const numbers = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);

const sizes = (columns: unknown[][]): number[] => columns.map((column) => column.length);

describe('раскладка номеров по колонкам', () => {
  it('пустой список — без колонок', () => {
    expect(splitIntoColumns([])).toEqual([]);
    expect(splitIntoSheets([])).toEqual([]);
  });

  it('пока номеров не больше колонки — одна колонка', () => {
    expect(sizes(splitIntoColumns(numbers(1)))).toEqual([1]);
    expect(sizes(splitIntoColumns(numbers(MAX_ROWS_PER_COLUMN)))).toEqual([MAX_ROWS_PER_COLUMN]);
  });

  it('колонки одной длины, а при остатке длинная — первая', () => {
    expect(sizes(splitIntoColumns(numbers(9)))).toEqual([5, 4]);
    expect(sizes(splitIntoColumns(numbers(11)))).toEqual([6, 5]);
    expect(sizes(splitIntoColumns(numbers(13)))).toEqual([7, 6]);
    expect(sizes(splitIntoColumns(numbers(17)))).toEqual([6, 6, 5]);
    expect(sizes(splitIntoColumns(numbers(19)))).toEqual([7, 6, 6]);
  });

  it('полный лист — ровно лимит колонок по лимиту карточек, без одиночной колонки в конце', () => {
    const max = MAX_ROWS_PER_COLUMN * MAX_COLUMNS_PER_SHEET;
    expect(sizes(splitIntoColumns(numbers(max - 5)))).toEqual([8, 7, 7, 7, 7, 7]);
    expect(sizes(splitIntoColumns(numbers(max)))).toEqual(
      Array(MAX_COLUMNS_PER_SHEET).fill(MAX_ROWS_PER_COLUMN),
    );
  });

  it('номера идут сверху вниз, затем в следующей колонке', () => {
    expect(splitIntoColumns(numbers(9))).toEqual([
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9],
    ]);
  });

  it('что не влезло в лист — следующей картинкой', () => {
    const max = MAX_ROWS_PER_COLUMN * MAX_COLUMNS_PER_SHEET;
    const sheets = splitIntoSheets(numbers(max + 3));

    expect(sheets).toHaveLength(2);
    expect(sheets[0].flat()).toEqual(numbers(max));
    expect(sizes(sheets[1])).toEqual([3]);
  });
});

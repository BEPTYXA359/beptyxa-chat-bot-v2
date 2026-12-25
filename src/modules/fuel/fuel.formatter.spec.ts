import { describe, expect, it } from 'vitest';
import { buildFuelPrices } from './fuel.service';
import {
  buildFuelSummary,
  formatFuelChanges,
  formatFuelDate,
  formatFuelPrices,
} from './fuel.formatter';
import { change, snapshot } from './fuel.fixtures';
import { fuelChangeKey } from './fuel.types';

const changedSnapshot = () =>
  snapshot({
    hasChanges: true,
    changes: [
      change({ fuelKey: '92_ecto', delta: 0.5, label: 'АИ-92 ЭКТО' }),
      change({
        network: 'tatneft',
        fuelKey: '95',
        label: 'АИ-95',
        oldPrice: 75,
        newPrice: 74.75,
        delta: -0.25,
      }),
    ],
  });

const lastDeltas = () =>
  new Map([
    [fuelChangeKey('lukoil', '92_ecto'), { delta: 0.5, at: new Date('2026-12-19T06:00:00.000Z') }],
    [fuelChangeKey('tatneft', '95'), { delta: -0.25, at: new Date('2026-12-18T20:00:00.000Z') }],
  ]);

describe('buildFuelSummary', () => {
  const summary = buildFuelSummary(buildFuelPrices(snapshot(), new Map()));

  it('собирает колонки по сетям, без разделения на марки', () => {
    expect(summary.columns.map((column) => column.title)).toEqual([
      'Лукойл',
      'Роснефть',
      'Татнефть',
    ]);
  });

  it('объединяет одинаковые виды топлива в строки по порядку 92→95→98→100→ДТ→Газ', () => {
    expect(summary.rows.map((row) => row.key)).toEqual(['92', '95', '98', '100', 'dt', 'gas']);
    const row92 = summary.rows.find((row) => row.key === '92')!;
    expect(row92.label).toBe('АИ-92');
    // у Лукойла в колонке ЭКТО-цена, ЕВРО скрыто
    expect(row92.cells.map((cell) => cell?.price ?? null)).toEqual([70.29, 68.8, 69.35]);
    const row98 = summary.rows.find((row) => row.key === '98')!;
    // АИ-98 есть только у Татнефти
    expect(row98.cells.map((cell) => cell?.price ?? null)).toEqual([null, null, 104.25]);
  });

  it('в таблице только известные сети: пустые сети не дают колонок', () => {
    const empty = buildFuelSummary(buildFuelPrices(snapshot({ networks: {} }), new Map()));
    expect(empty.columns).toEqual([]);
    expect(empty.rows).toEqual([]);
  });
});

describe('formatFuelPrices', () => {
  it('рисует сводную таблицу: цены по центру, без «₽ за литр» и легенды', () => {
    const message = formatFuelPrices(buildFuelPrices(snapshot(), new Map()));
    expect(message.richHtml).toContain('<h2>⛽ Цены на топливо</h2>');
    expect(message.richHtml).toContain('<th>Лукойл</th>');
    expect(message.richHtml).toContain('<th>Роснефть</th>');
    expect(message.richHtml).toContain('<th>Татнефть</th>');
    expect(message.richHtml).toContain('<td align="center">70,29</td>');
    expect(message.richHtml).toContain('<td align="center">—</td>');
    expect(message.richHtml).toContain('Обновлено 19 декабря, 09:00 МСК');
    expect(message.richHtml).not.toContain('₽ за литр');
    expect(message.richHtml).not.toContain('цифра сверху');
    expect(message.fallbackHtml).toHaveLength(1);
    expect(message.fallbackHtml[0]).toContain('<pre>');
    expect(message.fallbackHtml[0]).toContain('70,29');
  });

  it('нижний ряд «Изменение» — дата последнего изменения по каждой сети', () => {
    const message = formatFuelPrices(buildFuelPrices(snapshot(), lastDeltas()));
    expect(message.richHtml).toContain('<td>Изменение</td>');
    // лукойл — 19.12, татнефть — 18.12 (2026-12-18T20:00Z уже 18.12 в Москве), роснефть — прочерк;
    // дата обычным текстом, без обёрток
    expect(message.richHtml).toContain('<td align="center">19.12</td>');
    expect(message.richHtml).toContain('<td align="center">18.12</td>');
    expect(message.richHtml).toContain('<td align="center">—</td>');
    expect(message.richHtml).not.toContain('<sub>');
    // ряд идёт после «Газ», до закрывающей таблицы
    expect(message.richHtml.indexOf('<td>Изменение</td>')).toBeGreaterThan(
      message.richHtml.indexOf('<td>Газ</td>'),
    );
    expect(message.richHtml.indexOf('<td>Изменение</td>')).toBeLessThan(
      message.richHtml.indexOf('</table>'),
    );
    // в fallback-таблице тот же ряд
    expect(message.fallbackHtml[0]).toContain('Изменение');
    expect(message.fallbackHtml[0]).toContain('19.12');
    expect(message.fallbackHtml[0]).toContain('18.12');
  });

  it('дельта последнего обновления — надстрочной цифрой у цены', () => {
    const message = formatFuelPrices(buildFuelPrices(changedSnapshot(), new Map()));
    expect(message.richHtml).toContain('<td align="center">70,29<sup>+0,50</sup></td>');
    expect(message.richHtml).toContain('<td align="center">74,75<sup>−0,25</sup></td>');
    expect(message.fallbackHtml[0]).toContain('70,29 +0,50');
    expect(message.fallbackHtml[0]).toContain('74,75 −0,25');
    // отдельного блока «Изменения:» под таблицей больше нет
    expect(message.richHtml).not.toContain('Изменения:');
  });

  it('помечает последнюю известную цену звёздочкой и сноской', () => {
    const withStale = snapshot();
    withStale.networks.rosneft.resolved['92'] = {
      fuelKey: '92',
      label: 'АИ-92',
      price: 68.8,
      stale: true,
    };
    const message = formatFuelPrices(buildFuelPrices(withStale, new Map()));
    expect(message.richHtml).toContain('<td align="center">68,80*</td>');
    expect(message.richHtml).toContain('* — последняя известная цена, топливо временно не найдено');
    expect(message.fallbackHtml[0]).toContain('68,80*');
    expect(message.fallbackHtml[0]).toContain(
      '* — последняя известная цена, топливо временно не найдено',
    );
  });

  it('рисует заглушку, когда ни у одной сети нет цен', () => {
    const empty = snapshot({
      networks: {
        lukoil: { network: 'lukoil', networkName: 'Лукойл', resolved: { '92_ecto': null } },
      },
    });
    const message = formatFuelPrices(buildFuelPrices(empty, new Map()));
    expect(message.richHtml).toContain('Пока нет цен');
    expect(message.fallbackHtml[0]).toContain('Пока нет цен');
  });

  it('экранирует html в названиях сетей и видах топлива', () => {
    const hostile = snapshot({
      networks: {
        rosneft: {
          network: 'rosneft',
          networkName: 'Роснефть <&>',
          resolved: { ai95: { fuelKey: 'ai95', label: 'АИ-95<&>', price: 74.1 } },
        },
      },
    });
    const message = formatFuelPrices(buildFuelPrices(hostile, new Map()));
    expect(message.richHtml).toContain('<th>Роснефть &lt;&amp;&gt;</th>');
    expect(message.richHtml).toContain('<td>АИ-95&lt;&amp;&gt;</td>');
  });
});

describe('formatFuelChanges', () => {
  it('рисует уведомление «выросли» с таблицей было/стало', () => {
    const message = formatFuelChanges(
      buildFuelPrices(
        snapshot({
          hasChanges: true,
          changes: [change({ fuelKey: '92_ecto', delta: 0.5, label: 'АИ-92 ЭКТО' })],
        }),
        new Map(),
      ),
    )!;
    expect(message.richHtml).toContain('Цены на топливо выросли');
    expect(message.richHtml).toContain('<h3>Лукойл</h3>');
    expect(message.richHtml).toContain('<td>АИ-92 ЭКТО</td>');
    expect(message.richHtml).toContain('<td>69,79</td><td>70,29</td><td><b>+0,50</b></td>');
    expect(message.fallbackHtml[0]).toContain('АИ-92 ЭКТО: 69,79 → 70,29 (+0,50)');
    // подвала с датой и подсказкой больше нет
    expect(message.richHtml).not.toContain('отключить уведомления');
    expect(message.fallbackHtml[0]).not.toContain('МСК');
  });

  it('называет смешанные изменения изменением, а не ростом', () => {
    const message = formatFuelChanges(buildFuelPrices(changedSnapshot(), new Map()))!;
    expect(message.richHtml).toContain('Цены на топливо изменились');
    expect(message.richHtml).toContain('−0,25');
  });

  it('не уведомляет о появлении и пропаже цены, в смешанном снапшоте берёт только price_changed', () => {
    const nonPriceChanges = [
      change({
        fuelKey: '100_ecto',
        label: 'АИ-100 ЭКТО',
        kind: 'appeared',
        oldPrice: null,
        newPrice: 103.5,
        delta: null,
      }),
      change({
        fuelKey: 'dt_ecto',
        label: 'ДТ ЭКТО',
        kind: 'disappeared',
        oldPrice: 88.68,
        newPrice: null,
        delta: null,
      }),
    ];
    expect(
      formatFuelChanges(
        buildFuelPrices(snapshot({ hasChanges: true, changes: nonPriceChanges }), new Map()),
      ),
    ).toBeNull();

    const message = formatFuelChanges(
      buildFuelPrices(
        snapshot({
          hasChanges: true,
          changes: [...nonPriceChanges, change({ fuelKey: '92_ecto', delta: 0.5 })],
        }),
        new Map(),
      ),
    )!;
    expect(message.richHtml).toContain('АИ-92 ЭКТО');
    expect(message.richHtml).not.toContain('АИ-100 ЭКТО');
    expect(message.richHtml).not.toContain('ДТ ЭКТО');
    expect(message.richHtml).not.toContain('появилось');
    expect(message.richHtml).not.toContain('пропало');
  });

  it('не уведомляет о смене наличия: мало/в наличии не про цену', () => {
    const availabilityOnly = buildFuelPrices(
      snapshot({
        hasChanges: true,
        changes: [
          change({
            fuelKey: '95_ecto',
            label: 'АИ-95 ЭКТО',
            kind: 'availability_changed',
            oldPrice: 76.49,
            newPrice: 76.49,
            delta: 0,
            oldAvailability: 'available',
            newAvailability: 'low',
          }),
        ],
      }),
      new Map(),
    );
    expect(formatFuelChanges(availabilityOnly)).toBeNull();

    // ценовое изменение среди наличных всё равно уведомляет, но «наличие» в текст не попадает
    const mixed = buildFuelPrices(
      snapshot({
        hasChanges: true,
        changes: [
          change({ fuelKey: '92_ecto', delta: 0.5, label: 'АИ-92 ЭКТО' }),
          change({
            fuelKey: '95_ecto',
            label: 'АИ-95 ЭКТО',
            kind: 'availability_changed',
            oldPrice: 76.49,
            newPrice: 76.49,
            delta: 0,
            oldAvailability: 'available',
            newAvailability: 'low',
          }),
        ],
      }),
      new Map(),
    );
    const message = formatFuelChanges(mixed)!;
    expect(message.richHtml).toContain('Цены на топливо выросли');
    expect(message.richHtml).not.toContain('наличие');
    expect(message.fallbackHtml[0]).not.toContain('наличие');
  });

  it('не уведомляет, когда видимых изменений нет', () => {
    expect(formatFuelChanges(buildFuelPrices(snapshot(), new Map()))).toBeNull();
  });
});

describe('formatFuelDate', () => {
  it('форматирует по московскому времени, включая переход через полночь', () => {
    expect(formatFuelDate(new Date('2026-12-19T06:00:00.000Z'))).toBe('19 декабря, 09:00');
    expect(formatFuelDate(new Date('2026-01-01T21:30:00.000Z'))).toBe('2 января, 00:30');
  });
});

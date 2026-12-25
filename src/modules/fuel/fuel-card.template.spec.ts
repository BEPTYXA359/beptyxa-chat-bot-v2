import { describe, expect, it } from 'vitest';
import { buildFuelChangesCardHtml, buildFuelPricesCardHtml } from './fuel-card.template';
import { buildFuelPrices } from './fuel.service';
import { change, snapshot } from './fuel.fixtures';
import { fuelChangeKey, type FuelChange, type FuelPrices } from './fuel.types';

const prices = (changes: FuelChange[] = []): FuelPrices =>
  buildFuelPrices(
    snapshot({ hasChanges: changes.length > 0, changes }),
    new Map([
      [
        fuelChangeKey('lukoil', '92_ecto'),
        { delta: 0.5, at: new Date('2026-12-19T06:00:00.000Z') },
      ],
    ]),
  );

describe('карточка актуальных цен', () => {
  it('показывает три строки с фирменными плашками, ценами, дельтами и датами изменений', () => {
    const html = buildFuelPricesCardHtml(
      prices([
        change({ fuelKey: '92_ecto', delta: 0.5 }),
        change({ network: 'tatneft', fuelKey: '95', delta: -0.25 }),
      ]),
    );

    expect(html).toContain('data-price-layout="typography-stack"');
    expect(html.match(/data-price-board=/g)).toHaveLength(3);
    expect(html.match(/data-brand-panel=/g)).toHaveLength(3);
    expect(html).not.toContain('АЗС 01');
    expect(html).not.toContain('АЗС 02');
    expect(html).not.toContain('АЗС 03');
    expect(html).toContain('--brand-panel:#f0f0f0');
    expect(html).toContain('fuel-brand-tat');
    expect(html).toContain('fuel-brand-neft');
    expect(html.match(/data-price-cell=/g)).toHaveLength(18);
    expect(html).toContain('data-price-board="lukoil"');
    expect(html).toContain('data-price-board="rosneft"');
    expect(html).toContain('data-price-board="tatneft"');
    expect(html).toContain('data-brand-name="lukoil"');
    expect(html).toContain('data-brand-name="rosneft"');
    expect(html).toContain('data-brand-name="tatneft"');
    expect(html).not.toContain('<svg');
    expect(html).toContain('--brand-panel:#e63940');
    expect(html).toContain('--brand-panel:#ffcc00');
    expect(html).not.toContain('--brand-header:');
    expect(html).not.toContain('--brand-accent:');
    expect(html).not.toContain('--brand-foreground:');
    expect(html).toContain('70,29');
    expect(html).toContain('68,80');
    expect(html).toContain('74,75');
    expect(html).toContain('▲ +0,50');
    expect(html).toContain('▼ −0,25');
    expect(html).toMatch(/<\/div>\s*<span class="fuel-price-delta fuel-delta-up">▲ \+0,50<\/span>/);
    expect(html).toContain('19.12');
    expect(html).toContain('₽/л');
    expect(html).toContain('19 декабря, 09:00');
    expect(html).not.toContain('<h1>');
    expect(html).not.toContain('Данные сетей АЗС');
    expect(html).not.toContain('Цены за литр');
    expect(html).not.toContain('>Актуальная сводка<');
  });

  it('центрирует логотип плашки, а дату изменения ставит мелким чёрным текстом в правый нижний угол', () => {
    const html = buildFuelPricesCardHtml(prices());

    expect(html).toContain('text-align: center; text-transform: uppercase;');
    expect(html).toContain(
      'justify-self: end; margin: 10px -10px -10px 0; font-size: 11px; line-height: 1.2; color: #000; text-align: right;',
    );
  });

  it('нулевую дельту показывает нейтрально без стрелки снижения', () => {
    const current = prices();
    current.changes = [change({ fuelKey: '92_ecto', delta: 0 })];

    const html = buildFuelPricesCardHtml(current);

    expect(html).toContain('fuel-delta-neutral">0,00</span>');
    expect(html).not.toContain('▼ 0,00');
  });

  it('показывает сети, чьё обновление не удалось', () => {
    const current = prices();
    const html = buildFuelPricesCardHtml({ ...current, failedNetworks: ['Роснефть'] });

    expect(html).toContain('Не удалось обновить: Роснефть');
    expect(html).toContain('показаны предыдущие цены');
  });

  it('помечает последнюю известную цену звёздочкой и сноской', () => {
    const current = prices();
    const lukoil92 = current.networks[0].fuels.find((f) => f.fuelKey === '92_ecto')!;
    lukoil92.stale = true;

    const html = buildFuelPricesCardHtml(current);

    expect(html).toContain('70,29*');
    expect(html).toContain('* — последняя известная цена, топливо временно не найдено');
  });

  it('экранирует названия сетей и топлива', () => {
    const current = prices();
    const [first] = current.networks;
    current.networks = [
      {
        ...first,
        name: '<Сеть & "тест">',
        fuels: [{ ...first.fuels[0], label: '<АИ & "тест">' }],
      },
    ];

    const html = buildFuelPricesCardHtml(current);

    expect(html).toContain('&lt;Сеть &amp; &quot;тест&quot;&gt;');
    expect(html).toContain('&lt;АИ &amp; &quot;тест&quot;&gt;');
    expect(html).not.toContain('<Сеть & "тест">');
  });
});

describe('карточка изменений', () => {
  it('оформляет рост как красное предупреждение с переходом было → стало', () => {
    const html = buildFuelChangesCardHtml(prices([change({ fuelKey: '92_ecto', delta: 0.5 })]));

    expect(html).toContain('data-change-tone="up"');
    expect(html).toContain('fuel-arrow-icon fuel-arrow-up');
    expect(html).not.toContain('Внимание');
    expect(html).not.toContain('Было → стало · изменение цены за литр');
    expect(html).toContain('Цены на топливо выросли');
    expect(html).toContain('АИ-92 ЭКТО');
    expect(html).toContain('69,79');
    expect(html).toContain('70,29');
    expect(html).toContain('▲ +0,50');
    expect(html).toContain('data-brand-name="lukoil"');
    expect(html).not.toContain('<svg');
  });

  it('оформляет снижение зелёным, а смешанные изменения янтарным', () => {
    const down = buildFuelChangesCardHtml(prices([change({ fuelKey: '92_ecto', delta: -0.5 })]));
    const mixed = buildFuelChangesCardHtml(
      prices([
        change({ fuelKey: '92_ecto', delta: 0.5 }),
        change({ network: 'tatneft', fuelKey: '95', delta: -0.25 }),
      ]),
    );

    expect(down).toContain('data-change-tone="down"');
    expect(down).toContain('fuel-arrow-icon fuel-arrow-down');
    expect(down).toContain('Цены на топливо снизились');
    expect(down).toContain('▼ −0,50');
    expect(mixed).toContain('data-change-tone="mixed"');
    expect(mixed).toContain('fuel-arrow-icon fuel-arrow-mixed');
    expect(mixed).toContain('Цены на топливо изменились');
  });

  it('размещает несколько изменений каждой сети в общем горизонтальном блоке', () => {
    const html = buildFuelChangesCardHtml(
      prices([
        change({ fuelKey: '92_ecto', delta: 0.5 }),
        change({ fuelKey: '95_ecto', oldPrice: 75.79, newPrice: 76.49, delta: 0.7 }),
        change({ network: 'rosneft', fuelKey: '92', oldPrice: 68.4, newPrice: 68.8, delta: 0.4 }),
        change({ network: 'rosneft', fuelKey: 'gas', oldPrice: 43.4, newPrice: 43.2, delta: -0.2 }),
        change({ network: 'tatneft', fuelKey: '95', oldPrice: 75, newPrice: 74.75, delta: -0.25 }),
        change({ network: 'tatneft', fuelKey: '98', oldPrice: 103, newPrice: 104.25, delta: 1.25 }),
      ]),
    );

    expect(html).toContain('data-change-layout="horizontal-panels"');
    expect(html.match(/data-change-network=/g)).toHaveLength(3);
    expect(html.match(/data-change-row=/g)).toHaveLength(6);
    expect(html).not.toContain('позици');
    expect(html).not.toContain('fuel-change-count');
    expect(html).toContain('fuel-change-brand-name');
    expect(html).toContain('text-transform: uppercase');
    expect(html).toContain('text-box: trim-both cap alphabetic');
  });

  it('показывает только price_changed и скрывает появление, пропажу и изменения наличия', () => {
    const html = buildFuelChangesCardHtml(
      prices([
        change({
          fuelKey: '100_ecto',
          kind: 'appeared',
          oldPrice: null,
          newPrice: 103.5,
          delta: null,
        }),
        change({
          fuelKey: 'dt_ecto',
          kind: 'disappeared',
          oldPrice: 88.68,
          newPrice: null,
          delta: null,
        }),
        change({
          kind: 'availability_changed',
          label: 'Скрытое наличие',
          newPrice: 76.49,
          delta: 0,
        }),
        change({ fuelKey: '92_ecto', label: 'Видимый рост', delta: 0.5 }),
      ]),
    );

    expect(html).not.toContain('появилось');
    expect(html).not.toContain('пропало');
    expect(html).not.toContain('Скрытое наличие');
    expect(html).not.toContain('data-change-row="100_ecto"');
    expect(html).not.toContain('data-change-row="dt_ecto"');
    expect(html).toContain('Видимый рост');
    expect(html.match(/data-change-row=/g)).toHaveLength(1);
  });
});

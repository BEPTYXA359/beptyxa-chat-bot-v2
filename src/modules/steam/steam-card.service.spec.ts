import { describe, expect, it, vi } from 'vitest';
import type { CurrencyService } from '../currency/currency.service';
import type { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import type { SteamHeroImage } from './steam-hero.service';
import { SteamCardService, type SteamCardInput } from './steam-card.service';
import { CARD_WIDTH_SINGLE, CARD_WIDTH_SPLIT } from './steam-card.template';
import { SteamService } from './steam.service';
import type { ConvertedEdition, SteamConversionOptions } from './steam.types';

const steam = new SteamService({ convertPrice: vi.fn() } as unknown as CurrencyService);
const options: SteamConversionOptions = {
  path: 'converter',
  targetCurrency: 'RUB',
  ratesSource: 'openexchangerates',
  extraPercent: 2.5,
};

const edition = (patch: Partial<ConvertedEdition> = {}): ConvertedEdition => ({
  name: 'Базовая игра',
  originalPrice: null,
  finalPrice: 1000,
  discountPercent: null,
  isFree: false,
  currency: 'KZT',
  convertedPrice: 5000,
  targetCurrency: 'RUB',
  extraPercent: 2.5,
  ...patch,
});

const input = (patch: Partial<SteamCardInput> = {}): SteamCardInput => ({
  info: {
    editions: [],
    subscriptions: [],
    dlcIds: [],
    headerImage: 'https://cdn.example.com/steam/apps/100/header.jpg',
    gameName: 'Test Game',
    hasRussianText: true,
    hasRussianVoice: false,
    releaseDate: '20 дек. 2026',
    isComingSoon: true,
    isGameFree: false,
    currency: 'KZT',
  },
  editions: [edition()],
  subscriptions: [],
  bundles: [],
  options,
  ...patch,
});

const dlcList = (count: number): ConvertedEdition[] =>
  Array.from({ length: count }, (_, index) => edition({ name: `DLC ${index + 1}` }));

/** Геометрия карточки в числах — как её замерил бы настоящий рендерер */
const CARD_PADDING = 32;
/** Шапка панели списка: заголовок, подписи колонок, поля */
const PANEL_HEAD = 130;
/** Подвал панели: итог и примечание о скрытых */
const PANEL_FOOTER = 70;
/** Отступ продолжения от колонок */
const BAND_GAP = 24;
/** У последней строки списка нет нижних полей и рамки */
const LAST_ROW_TRIM = 13;

interface FakeRow {
  name: string;
  discount: boolean;
}

const rowsOf = (listHtml: string): FakeRow[] =>
  listHtml
    .split('<div class="price-row')
    .slice(1)
    .map((piece) => ({
      discount: piece.includes('<span class="discount">'),
      name: /<div class="edition-name">([^<]*)<\/div>/.exec(piece)?.[1] ?? '',
    }));

const sectionHtml = (html: string, className: string): string => {
  const start = html.indexOf(className);
  return start === -1 ? '' : html.slice(start, html.indexOf('</section>', start));
};

const listHeight = (rows: FakeRow[], rowHeight: (row: FakeRow) => number): number =>
  rows.length === 0 ? 0 : sum(rows.map(rowHeight)) - LAST_ROW_TRIM;
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/**
 * Рендерер с подменённым замером: раскладку считает по HTML карточки — сколько строк
 * в правой колонке, сколько в продолжении — и заданным высотам
 */
const createService = ({
  hero,
  leftHeight = 1000,
  rowHeight = () => 80,
}: {
  hero?: SteamHeroImage;
  /** Естественная высота левой колонки — обложка, название, издания, бандлы */
  leftHeight?: number;
  rowHeight?: (row: FakeRow) => number;
} = {}) => {
  const render = vi.fn().mockResolvedValue(Buffer.from('png'));
  const layout = vi.fn(async (call: { html: string; extraSelectors?: string[] }) => {
    const isMeasure = call.html.includes('class="card measure"');
    const mainRows = rowsOf(sectionHtml(call.html, 'dlc-main">'));
    const bandHtml = sectionHtml(call.html, 'dlc-band');
    const bandColumns = bandHtml
      ? bandHtml
          .split('<div class="band-col">')
          .slice(1)
          .map((columnHtml) => rowsOf(columnHtml))
      : [];
    const heightOf = (rows: FakeRow[], hasFooter: boolean): number =>
      rows.length === 0
        ? 0
        : PANEL_HEAD + listHeight(rows, rowHeight) + (hasFooter ? PANEL_FOOTER : 0);
    const mainHasFooter = sectionHtml(call.html, 'dlc-main">').includes('panel-footer');
    const mainNatural = heightOf(mainRows, mainHasFooter);
    const columnHeights = bandColumns.map((rows) => listHeight(rows, rowHeight));
    // высоту продолжения задаёт более длинная из его двух колонок
    const bandNatural =
      bandColumns.length === 0 ? 0 : PANEL_HEAD + Math.max(...columnHeights) + PANEL_FOOTER;
    const top = Math.max(leftHeight, mainNatural);
    const isSplit = call.html.includes('class="split narrow"');
    const heightFor = (selector: string): number[] => {
      switch (selector) {
        case '.col-main':
          return [isSplit ? (isMeasure ? leftHeight : top) : leftHeight];
        case '.dlc-main':
          return [isMeasure ? mainNatural : top];
        case '.dlc-main .panel-footer':
          return mainHasFooter ? [PANEL_FOOTER] : [];
        case '.dlc-band':
          return [bandNatural];
        case '.band-col':
          return columnHeights;
        default:
          return [];
      }
    };
    return {
      height: 2 * CARD_PADDING + top + (bandColumns.length === 0 ? 0 : BAND_GAP + bandNatural),
      // у последней строки каждого списка нет нижних полей и рамки — она и замеряется ниже
      itemHeights: [mainRows, ...bandColumns].flatMap((rows) =>
        rows.map((row, index) => rowHeight(row) - (index === rows.length - 1 ? LAST_ROW_TRIM : 0)),
      ),
      extraHeights: (call.extraSelectors ?? []).flatMap(heightFor),
    };
  });
  const renderer = { render, layout } as unknown as HtmlImageRenderer;
  const heroService = { get: vi.fn().mockResolvedValue(hero) };
  const service = new SteamCardService(renderer, steam, heroService);
  return { service, render, layout, heroService };
};

const renderCard = async (
  cardInput: SteamCardInput,
  setup: Parameters<typeof createService>[1] = {},
) => {
  const harness = createService(setup);
  const result = await harness.service.render(cardInput);
  expect(result.image).toEqual(Buffer.from('png'));
  const call = harness.render.mock.calls[0][0];
  // ширина следует раскладке: карточка с DLC широкая, без него — узкая
  const isSplit = call.html.includes('class="split narrow"');
  expect(call.width).toBe(isSplit ? CARD_WIDTH_SPLIT : CARD_WIDTH_SINGLE);
  expect(call.html).toContain(`width: ${call.width}px`);
  return { ...harness, result, html: call.html as string };
};

/** Имена DLC, которые попали в переданный кусок разметки */
const namesIn = (html: string): string[] =>
  rowsOf(html)
    .map((row) => row.name)
    .filter(Boolean);

describe('SteamCardService', () => {
  it('выводит издания, скидки, подписки и бандлы', async () => {
    const { html } = await renderCard(
      input({
        info: { ...input().info, isComingSoon: false },
        editions: [
          edition({ originalPrice: 2000, discountPercent: 50 }),
          edition({ name: 'Free', finalPrice: 0, convertedPrice: 0, isFree: true }),
        ],
        subscriptions: [edition({ name: 'EA Play / мес.', finalPrice: 300 })],
        bundles: [edition({ name: 'Complete Pack (2 игры)' })],
      }),
    );

    expect(html).toContain('Издания');
    expect(html).toContain('−50%');
    expect(html).toContain('Бесплатно');
    expect(html).toContain('Подписка');
    expect(html).toContain('/ мес.');
    expect(html).toContain('Бандлы');
    expect(html).toContain('Complete Pack (2 игры)');
    // без DLC карточка в одну колонку на всю ширину
    expect(html).not.toContain('class="split narrow"');
  });

  it('выводит русский язык, дату выхода и статус прекращённых продаж', async () => {
    const upcoming = await renderCard(input());
    const stopped = await renderCard(
      input({
        info: {
          ...input().info,
          hasRussianText: false,
          hasRussianVoice: false,
          isComingSoon: false,
          releaseDate: null,
        },
        editions: [],
      }),
    );

    expect(upcoming.html).toContain('Русский текст');
    expect(upcoming.html).not.toContain('Русская озвучка');
    expect(upcoming.html).toContain('Дата выхода:');
    expect(stopped.html).toContain('Продажи прекращены');
  });

  it('бейджи русского текста и озвучки включаются своими флагами независимо', async () => {
    const both = await renderCard(
      input({ info: { ...input().info, hasRussianText: true, hasRussianVoice: true } }),
    );
    expect(both.html).toContain('>Русский текст</span>');
    expect(both.html).toContain('>Русская озвучка</span>');

    const none = await renderCard(
      input({ info: { ...input().info, hasRussianText: false, hasRussianVoice: false } }),
    );
    expect(none.html).not.toContain('Русский текст');
    expect(none.html).not.toContain('Русская озвучка');
    expect(none.html).toContain('<span class="badge">STEAM</span>');
  });

  it('экранирует динамические строки и встраивает одиночную обложку как data URI', async () => {
    const { html } = await renderCard(
      input({
        info: { ...input().info, gameName: '<Game & "Name">' },
        editions: [edition({ name: '<Deluxe & "All">' })],
      }),
      { hero: { data: Buffer.from('image'), mimeType: 'image/jpeg' } },
    );

    expect(html).toContain('&lt;Game &amp; &quot;Name&quot;&gt;');
    expect(html).toContain('&lt;Deluxe &amp; &quot;All&quot;&gt;');
    expect(html).not.toContain('<Game & "Name">');
    expect(html).toContain('data:image/jpeg;base64,aW1hZ2U=');
    expect(html).not.toContain('<img class="hero-logo"');
  });

  it('обложку из библиотеки вставляет фоном и логотипом по центру', async () => {
    const { html } = await renderCard(input(), {
      hero: {
        background: { data: Buffer.from('hero'), mimeType: 'image/jpeg' },
        logo: { data: Buffer.from('logo'), mimeType: 'image/png' },
      },
    });

    expect(html).toContain(
      '<div class="hero"><img src="data:image/jpeg;base64,aGVybw==" alt="">' +
        '<img class="hero-logo" src="data:image/png;base64,bG9nbw==" alt=""></div>',
    );
  });

  it('загружает обложку по адресу из appdetails', async () => {
    const { heroService, html } = await renderCard(input());

    expect(heroService.get).toHaveBeenCalledWith(
      'https://cdn.example.com/steam/apps/100/header.jpg',
    );
    // обложки нет — плейсхолдер
    expect(html).toContain('hero-placeholder');
  });
});

describe('SteamCardService — раскладка DLC', () => {
  it('без DLC карточку только меряет: масштаб подбирается по длинной стороне', async () => {
    const { render, layout } = await renderCard(input(), { leftHeight: 1000 });

    expect(layout).toHaveBeenCalledTimes(1);
    // карточка 1064 px ниже своей ширины 1200: предел Telegram дал бы 2559 / 1200 > 2x,
    // берём 2x — PNG 2400 px по ширине с запасом укладывается в предел
    expect(render.mock.calls[0][0].deviceScaleFactor).toBe(2);
  });

  it('замер и рендер идут в ширине своей раскладки', async () => {
    const single = await renderCard(input());
    expect(single.layout.mock.calls[0][0].width).toBe(CARD_WIDTH_SINGLE);

    const split = await renderCard(input({ dlc: dlcList(3) }));
    expect(split.layout.mock.calls[0][0].width).toBe(CARD_WIDTH_SPLIT);
  });

  it('масштаб рендера подбирается так, чтобы длинная сторона PNG была ровно 2560 px', async () => {
    const tall = await renderCard(input(), { leftHeight: 2000 });
    // карточка 2064 px: 2559 / 2060 — на пиксель ниже предела Telegram с запасом на округление
    expect(tall.render.mock.calls[0][0].deviceScaleFactor).toBeCloseTo(2559 / 2064, 9);

    const overLimit = await renderCard(input(), { leftHeight: 3000 });
    // выше предела Telegram ужмёт и так — считаем в 1x
    expect(overLimit.render.mock.calls[0][0].deviceScaleFactor).toBe(1);
  });

  it('короткий список DLC целиком стоит в колонке справа от игры', async () => {
    const { html, result, layout } = await renderCard(input({ dlc: dlcList(3) }));

    expect(result.dlcHiddenCount).toBe(0);
    expect(html).toContain('class="split narrow"');
    expect(html).toContain('class="col-main"');
    expect(namesIn(sectionHtml(html, 'dlc-main">'))).toEqual(['DLC 1', 'DLC 2', 'DLC 3']);
    expect(html).not.toContain('dlc-band');
    expect(html).toContain('Итого (3 шт.)');
    expect(html).not.toContain('и ещё');
    // один замер — сразу с заглушкой и примечанием, чтобы увидеть высоту панели целиком
    expect(layout).toHaveBeenCalledTimes(1);
    const probe = layout.mock.calls[0][0];
    expect(probe.extraSelectors).toEqual(['.col-main', '.dlc-main', '.dlc-main .panel-footer']);
    expect(probe.html).toContain('class="card measure"');
    expect(probe.html).toContain('и ещё 1 позиция');
  });

  it('хвост из одной-трёх строк не выносится в продолжение — левая колонка дотягивается до правой', async () => {
    // в левую колонку 500 px влезает 4 строки (130 + 4 × 80), остаются ещё две
    const { html, result } = await renderCard(input({ dlc: dlcList(6) }), { leftHeight: 500 });

    expect(result.dlcHiddenCount).toBe(0);
    expect(html).not.toContain('dlc-band');
    expect(namesIn(sectionHtml(html, 'dlc-main">'))).toHaveLength(6);
  });

  it('что не влезло в колонку справа, идёт в продолжение на всю ширину под обеими колонками', async () => {
    // 4 строки справа (до низа левой колонки в 500 px), остальные 16 — в продолжение: 8 и 8
    const { html, result, render } = await renderCard(input({ dlc: dlcList(20) }), {
      leftHeight: 500,
    });

    expect(result.dlcHiddenCount).toBe(0);
    expect(namesIn(sectionHtml(html, 'dlc-main">'))).toEqual(['DLC 1', 'DLC 2', 'DLC 3', 'DLC 4']);
    const band = sectionHtml(html, 'dlc-band');
    expect(band).toContain('DLC — продолжение');
    const [bandLeft, bandRight] = band.split('<div class="band-col">').slice(1).map(namesIn);
    expect(bandLeft).toHaveLength(8);
    expect(bandLeft[0]).toBe('DLC 5');
    expect(bandRight).toHaveLength(8);
    expect(bandRight.at(-1)).toBe('DLC 20');
    // итог — один, в последней панели со списком
    expect(html.match(/Итого \(\d+ шт\.\)/g)).toEqual(['Итого (20 шт.)']);
    expect(sectionHtml(html, 'dlc-main">')).not.toContain('Итого');
    // высота = поля 64 + левая колонка 500 + отступ 24 + панель 200 + 8 строк по 80 — меньше ширины карточки с DLC
    expect(render.mock.calls[0][0].deviceScaleFactor).toBeCloseTo(2559 / 2000, 9);
  });

  it('продолжение обрезается до целевой высоты, остаток считается скрытым', async () => {
    // на продолжение остаётся 2560 − 4 − 500 − 24 = 2032 px: панель 200 + по 22 строки (1760) в колонке
    const { html, result } = await renderCard(input({ dlc: dlcList(100) }), { leftHeight: 500 });

    expect(result.dlcHiddenCount).toBe(52);
    expect(namesIn(sectionHtml(html, 'dlc-main">'))).toHaveLength(4);
    const [bandLeft, bandRight] = sectionHtml(html, 'dlc-band')
      .split('<div class="band-col">')
      .slice(1)
      .map(namesIn);
    expect(bandLeft).toHaveLength(22);
    expect(bandRight).toHaveLength(22);
    expect(bandRight.at(-1)).toBe('DLC 48');
    expect(html).toContain('…и ещё 52 позиции');
    expect(html).toContain('Итого (48 шт.)');
  });

  it('когда продолжению не хватает места даже на несколько строк, правая колонка заполняется до предела карточки', async () => {
    // левая колонка 2300 px: на продолжение остаётся меньше, чем панель без строк
    const { html, result } = await renderCard(input({ dlc: dlcList(60) }), { leftHeight: 2300 });

    expect(result.dlcHiddenCount).toBe(32);
    expect(html).not.toContain('dlc-band');
    expect(namesIn(sectionHtml(html, 'dlc-main">'))).toHaveLength(28);
    expect(html).toContain('…и ещё 32 позиции');
    expect(namesIn(sectionHtml(html, 'dlc-main">')).at(-1)).toBe('DLC 28');
  });

  it('строки разной высоты учитываются по одной: со скидкой выше, без скидки ниже', async () => {
    // на строки остаётся 440 − 200 = 240 px: строка со скидкой (83) и три без (51) — 236;
    // пятая со скидкой уже не влезает
    const mixed = dlcList(10).map((item, index) =>
      index % 4 === 0 ? edition({ ...item, originalPrice: 2000, discountPercent: 50 }) : item,
    );
    const { html, result } = await renderCard(input({ dlc: mixed }), {
      leftHeight: 440,
      rowHeight: (row) => (row.discount ? 83 : 51),
    });

    expect(result.dlcHiddenCount).toBe(0);
    expect(namesIn(sectionHtml(html, 'dlc-main">'))).toEqual(['DLC 1', 'DLC 2', 'DLC 3', 'DLC 4']);
    const [bandLeft, bandRight] = sectionHtml(html, 'dlc-band')
      .split('<div class="band-col">')
      .slice(1)
      .map(namesIn);
    expect(bandLeft).toEqual(['DLC 5', 'DLC 6', 'DLC 7']);
    expect(bandRight).toEqual(['DLC 8', 'DLC 9', 'DLC 10']);
  });

  it('PNG крупнее лимита Telegram пересчитывается в 1x', async () => {
    const harness = createService();
    const oversized = Buffer.alloc(9 * 1024 * 1024 + 1);
    harness.render.mockResolvedValueOnce(oversized);

    const result = await harness.service.render(input());

    expect(result.image).toEqual(Buffer.from('png'));
    expect(harness.render).toHaveBeenCalledTimes(2);
    expect(harness.render.mock.calls[0][0].deviceScaleFactor).toBe(2);
    expect(harness.render.mock.calls[1][0].deviceScaleFactor).toBeUndefined();
  });
});

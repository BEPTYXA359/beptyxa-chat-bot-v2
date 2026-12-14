import { afterAll, describe, expect, it } from 'vitest';
import type { CurrencyService } from '../currency/currency.service';
import { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import { SteamCardService, type SteamCardInput } from './steam-card.service';
import { CARD_WIDTH_SPLIT } from './steam-card.template';
import { SteamService } from './steam.service';
import type { ConvertedEdition, SteamConversionOptions } from './steam.types';

/** Реальный рендер в Chromium: проверяем раскладку колонок и лимиты фото Telegram */
describe('SteamCardService — реальный рендер', () => {
  const renderer = new HtmlImageRenderer(0);
  const steam = new SteamService({
    convertPrice: (amount: number) => amount * 0.19,
  } as unknown as CurrencyService);
  /** HTML последней отрисованной карточки — по нему проверяем, как легли колонки */
  const rendered: string[] = [];
  // обложку не грузим: плейсхолдер занимает столько же места по высоте
  const service = new SteamCardService(
    {
      render: (call) => {
        rendered.push(call.html);
        return renderer.render(call);
      },
      layout: (call) => renderer.layout(call),
    },
    steam,
    { get: async () => undefined },
  );

  afterAll(async () => {
    await renderer.close();
  });

  const options: SteamConversionOptions = {
    path: 'converter',
    targetCurrency: 'RUB',
    ratesSource: 'openexchangerates',
    extraPercent: 0,
  };

  const edition = (name: string, index = 0): ConvertedEdition => ({
    name,
    originalPrice: index % 4 === 0 ? 14_000 : null,
    finalPrice: index % 4 === 0 ? 7_000 : 9_000 + index * 37,
    discountPercent: index % 4 === 0 ? 50 : null,
    isFree: false,
    currency: 'KZT',
    convertedPrice: 1_700,
    targetCurrency: 'RUB',
    extraPercent: 0,
  });

  const shortNames = [
    'Scandinavian Expansion',
    'Going East!',
    'Vive la France!',
    'Heavy Cargo Pack',
    'Special Transport',
    'Beyond the Baltic Sea',
    'Road to the Black Sea',
    'Iberia',
    'High Power Cargo Pack',
    'Christmas Paint Jobs Pack',
  ];
  const longName =
    'Very Long Add-on Name That Definitely Wraps Onto a Second Line in the Card of the Game';
  const dlc = (count: number): ConvertedEdition[] =>
    Array.from({ length: count }, (_, index) =>
      edition(
        index % 5 === 0
          ? `${longName} ${index + 1}`
          : `${shortNames[index % shortNames.length]} ${index + 1}`,
        index,
      ),
    );

  const card = (dlcRows: ConvertedEdition[]): SteamCardInput => ({
    info: {
      editions: [],
      subscriptions: [],
      dlcIds: [],
      headerImage: null,
      gameName: 'Euro Truck Simulator 2',
      hasRussianText: true,
      hasRussianVoice: false,
      releaseDate: '18 окт. 2012',
      isComingSoon: false,
      isGameFree: false,
      currency: 'KZT',
    },
    editions: [
      edition('Базовая игра', 0),
      edition('Deluxe Edition', 4),
      edition('Gold Edition', 8),
    ],
    subscriptions: [],
    bundles: [edition('Complete Edition (9 игр)', 1), edition('Metal Edition (3 игры)', 5)],
    dlc: dlcRows,
    options,
  });

  const pngSize = (png: Buffer) => ({
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
  });
  const longSide = (png: Buffer): number => Math.max(pngSize(png).width, pngSize(png).height);
  /** Telegram хранит фото не крупнее 2560 px по длинной стороне */
  const TELEGRAM_PHOTO_MAX_DIMENSION = 2560;

  /** Естественные высоты колонок в последней отрисованной карточке — без растяжки друг до друга */
  const naturalColumns = async () => {
    const html = rendered.at(-1) ?? '';
    const { extraHeights, itemHeights } = await renderer.layout({
      html: html.replace('class="card"', 'class="card measure"'),
      width: CARD_WIDTH_SPLIT,
      itemsSelector: '.dlc-main .price-row',
      extraSelectors: ['.col-main', '.dlc-main'],
    });
    return { left: extraHeights[0] ?? 0, main: extraHeights[1] ?? 0, mainRowHeights: itemHeights };
  };

  it('карточка без DLC — в одну колонку, PNG с длинной стороной ровно в предел Telegram', async () => {
    const { image, dlcHiddenCount } = await service.render(card([]));

    expect(dlcHiddenCount).toBe(0);
    expect(rendered.at(-1)).not.toContain('class="split narrow"');
    expect(longSide(image)).toBeGreaterThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION - 3);
    expect(longSide(image)).toBeLessThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION + 1);
  });

  it('короткий список DLC целиком стоит в колонке справа от игры', async () => {
    const { image, dlcHiddenCount } = await service.render(card(dlc(3)));
    const size = pngSize(image);

    expect(dlcHiddenCount).toBe(0);
    expect(rendered.at(-1)).toContain('class="split narrow"');
    expect(rendered.at(-1)).not.toContain('dlc-band');
    // карточка шире, чем высока: длинная сторона PNG — ширина, ровно в пределе Telegram
    expect(size.width).toBeGreaterThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION - 3);
    expect(size.width).toBeLessThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION + 1);
    expect(size.height).toBeLessThan(size.width);
  });

  it('колонка DLC заполняется ровно до низа левой колонки, остальное — в продолжение под ними', async () => {
    const { image, dlcHiddenCount } = await service.render(card(dlc(80)));
    const size = pngSize(image);
    const { left, main, mainRowHeights } = await naturalColumns();

    expect(rendered.at(-1)).toContain('dlc-band');
    // в правой колонке не больше, чем до низа левой, и свободно меньше одной строки
    expect(main).toBeLessThanOrEqual(left);
    expect(left - main).toBeLessThan(Math.max(...mainRowHeights));
    // остальное не влезло — таблицей следом
    expect(dlcHiddenCount).toBeGreaterThan(0);
    expect(dlcHiddenCount).toBeLessThan(80);
    // карточка заполнена до предела высоты, но не выше
    expect(pngSize(image).height).toBeGreaterThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION - 3);
    expect(pngSize(image).height).toBeLessThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION + 1);
    expect(size.height).toBeGreaterThan(size.width);
  });

  it('даже очень длинный список не раздувает карточку', async () => {
    const { image, dlcHiddenCount } = await service.render(card(dlc(600)));

    expect(longSide(image)).toBeLessThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION + 1);
    const size = pngSize(image);
    expect(size.width + size.height).toBeLessThanOrEqual(10_000);
    // измеряются только первые 200 позиций — показано заведомо меньше, хвост посчитан по всему списку
    const shownCount = 600 - dlcHiddenCount;
    expect(shownCount).toBeGreaterThan(0);
    expect(shownCount).toBeLessThan(200);
  });
});

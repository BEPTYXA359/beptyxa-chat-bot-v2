import { afterAll, describe, expect, it } from 'vitest';
import type { CurrencyService } from '../currency/currency.service';
import { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import { SteamCardService, type SteamCardInput } from './steam-card.service';
import { SteamService } from './steam.service';
import type { ConvertedEdition, SteamConversionOptions } from './steam.types';

/** Реальный рендер в Chromium: проверяем, что карточка укладывается в лимиты фото Telegram */
describe('SteamCardService — реальный рендер', () => {
  const renderer = new HtmlImageRenderer(0);
  const steam = new SteamService({
    convertPrice: (amount: number) => amount * 0.19,
  } as unknown as CurrencyService);
  // обложку не грузим: плейсхолдер занимает столько же места по высоте
  const service = new SteamCardService(renderer, steam, { get: async () => undefined });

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

  it('карточка без DLC рендерится карточкой 1200 px шириной', async () => {
    const { image, dlcHiddenCount } = await service.render(card([]));
    const size = pngSize(image);

    expect(size.width).toBe(1200);
    expect(size.height).toBeGreaterThan(500);
    expect(dlcHiddenCount).toBe(0);
  });

  it('восемьдесят DLC помещаются на карточку целиком', async () => {
    const { image, dlcHiddenCount } = await service.render(card(dlc(80)));
    const size = pngSize(image);

    expect(dlcHiddenCount).toBe(0);
    expect(size.width + size.height).toBeLessThanOrEqual(10_000);
    expect(size.height).toBeGreaterThan(7_000);
  });

  it('из длинного списка DLC на карточке остаётся столько, чтобы влезть в лимит фото Telegram', async () => {
    const { image, dlcHiddenCount } = await service.render(card(dlc(130)));
    const size = pngSize(image);

    // Telegram отклоняет фото с шириной + высотой больше 10000
    expect(size.width + size.height).toBeLessThanOrEqual(10_000);
    // запас не съеден целиком: карточка заполнена почти до предела
    expect(size.height).toBeGreaterThan(8_000);
    expect(dlcHiddenCount).toBeGreaterThan(0);
    expect(dlcHiddenCount).toBeLessThan(130);
  });

  it('даже очень длинный список не раздувает карточку', async () => {
    const { image, dlcHiddenCount } = await service.render(card(dlc(600)));
    const size = pngSize(image);

    expect(size.width + size.height).toBeLessThanOrEqual(10_000);
    // измеряются только первые 200 строк — показано заведомо меньше, хвост посчитан по всему списку
    const shownCount = 600 - dlcHiddenCount;
    expect(shownCount).toBeGreaterThan(0);
    expect(shownCount).toBeLessThan(200);
  });
});

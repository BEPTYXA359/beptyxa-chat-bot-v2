import { describe, expect, it, vi } from 'vitest';
import type { CurrencyService } from '../currency/currency.service';
import type { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import type { SteamHeroImage } from './steam-hero.service';
import { SteamCardService, type SteamCardInput } from './steam-card.service';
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

/** Высота строки DLC в макете карточки */
const ROW_HEIGHT = 71;
const repeatingRows = (count: number, rowHeight = ROW_HEIGHT) => Array(count).fill(rowHeight);

/** Рендерер с подменённым замером: layout отвечает заранее заданной высотой карточки и высотами строк */
const createService = ({
  hero,
  layout = { height: 1000, itemHeights: [] },
}: {
  hero?: SteamHeroImage;
  layout?: { height: number; itemHeights: number[] };
} = {}) => {
  const render = vi.fn().mockResolvedValue(Buffer.from('png'));
  const measure = vi.fn().mockResolvedValue(layout);
  const renderer = { render, layout: measure } as unknown as HtmlImageRenderer;
  const heroService = { get: vi.fn().mockResolvedValue(hero) };
  const service = new SteamCardService(renderer, steam, heroService);
  return { service, render, measure, heroService };
};

const renderCard = async (
  cardInput: SteamCardInput,
  setup: Parameters<typeof createService>[1] = {},
) => {
  const harness = createService(setup);
  const result = await harness.service.render(cardInput);
  expect(result.image).toEqual(Buffer.from('png'));
  expect(harness.render).toHaveBeenCalledWith(expect.objectContaining({ width: 1200 }));
  const html = harness.render.mock.calls[0][0].html as string;
  return { ...harness, result, html };
};

describe('SteamCardService', () => {
  it('выводит издания, скидки, подписки, бандлы и описание конвертации', async () => {
    const { html, measure } = await renderCard(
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
    expect(html).toContain('цены: по курсу OpenExchangeRates + 2,5%');
    // без DLC замер раскладки не нужен
    expect(measure).not.toHaveBeenCalled();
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

  it('добавляет секцию DLC с итогом на карточку игры', async () => {
    const { html, result, measure } = await renderCard(
      input({
        dlc: [edition({ name: 'DLC 1', finalPrice: 1000 }), edition({ name: 'DLC 2' })],
      }),
    );

    expect(html).toContain('<section class="price-section dlc-section">');
    expect(html).toContain('<h2>DLC</h2>');
    expect(html).toContain('DLC 1');
    expect(html).toContain('Итого (2 шт.)');
    expect(html).not.toContain('и ещё');
    expect(result.dlcHiddenCount).toBe(0);
    expect(measure).toHaveBeenCalledWith(
      expect.objectContaining({ itemsSelector: '.dlc-section .price-row' }),
    );
  });

  it('когда всё влезает по высоте, отдаёт карточку со всеми DLC', async () => {
    const { html, result } = await renderCard(input({ dlc: dlcList(130) }), {
      layout: { height: 5000, itemHeights: repeatingRows(130, 30) },
    });

    expect(result.dlcHiddenCount).toBe(0);
    expect(html).toContain('DLC 130');
    expect(html).not.toContain('и ещё');
  });

  it('режет DLC-секцию по высоте карточки и показывает примечание о скрытых', async () => {
    const { html, result, measure } = await renderCard(input({ dlc: dlcList(130) }), {
      layout: { height: 12_000, itemHeights: repeatingRows(130) },
    });

    // всё, кроме строк: 12000 − 130 × 71; в лимит 8800 − запас влезает 84 строки
    expect(result.dlcHiddenCount).toBe(46);
    expect(html).toContain('DLC 84');
    expect(html).not.toContain('DLC 85');
    expect(html).toContain('и ещё 46 позиций');
    expect(html).toContain('Итого (84 шт.)');
    // замер идёт с примечанием, чтобы учесть его высоту
    const measuredHtml = measure.mock.calls[0][0].html as string;
    expect(measuredHtml).toContain('и ещё 1 позиция');
    expect(measuredHtml).toContain('DLC 130');
  });

  it('учитывает строки разной высоты: длинные названия занимают больше места', async () => {
    const { html, result } = await renderCard(input({ dlc: dlcList(3) }), {
      layout: { height: 8600 + 71 + 105 + 71, itemHeights: [71, 105, 71] },
    });

    expect(result.dlcHiddenCount).toBe(1);
    expect(html).toContain('DLC 2');
    expect(html).not.toContain('DLC 3');
    expect(html).toContain('и ещё 1 позиция');
  });

  it('когда не влезает ни одна строка, все DLC уходят в dlcHiddenCount', async () => {
    // всё, кроме двух строк, занимает 8758 — строка уже не влезает в лимит 8800 − запас
    const { html, result } = await renderCard(input({ dlc: dlcList(2) }), {
      layout: { height: 8900, itemHeights: repeatingRows(2) },
    });

    expect(result.dlcHiddenCount).toBe(2);
    expect(html).not.toContain('<h2>DLC</h2>');
  });
});

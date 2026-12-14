import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CurrencyService } from '../currency/currency.service';
import type { EditionInfo, SteamConversionOptions } from './steam.types';

// уменьшаем лимит кэша, чтобы тест вытеснения не гонял сотни запросов
vi.mock('./steam.types', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./steam.types')>()),
  STEAM_CACHE_MAX_ENTRIES: 2,
}));

// импорт сервиса тянет logger → config, который требует NODE_ENV=development|production (vitest ставит test)
process.env.NODE_ENV = 'development';
const { SteamService } = await import('./steam.service');

const createService = (
  convertPrice: CurrencyService['convertPrice'],
): InstanceType<typeof SteamService> =>
  new SteamService({ convertPrice } as unknown as CurrencyService);

const browseResponse = {
  response: {
    store_items: [
      {
        success: 1,
        purchase_options: [
          {
            packageid: 2481,
            purchase_option_name: 'Left 4 Dead 2',
            final_price_in_cents: '290000',
          },
          {
            bundleid: 233,
            purchase_option_name: 'Left 4 Dead Bundle',
            final_price_in_cents: '435000',
            bundle_discount_pct: 25,
            price_before_bundle_discount: '580000',
            included_game_count: 2,
          },
          {
            bundleid: 232,
            purchase_option_name: 'Valve Complete Pack',
            final_price_in_cents: '3231000',
            bundle_discount_pct: 10,
            price_before_bundle_discount: '3590000',
            included_game_count: 20,
          },
          {
            bundleid: 234,
            purchase_option_name: 'Left 4 Dead 2 Deluxe Bundle',
            final_price_in_cents: '580000',
            included_game_count: 1,
          },
        ],
      },
    ],
  },
};

const getFetchMock = (payload: unknown): ReturnType<typeof vi.fn> =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(payload), { status: 200 }));

describe('getBundlesInfo', () => {
  it('достаёт только бандлы: цена из строки в валюте региона, скидка и число игр в имени', async () => {
    const fetchMock = getFetchMock(browseResponse);
    vi.stubGlobal('fetch', fetchMock);
    const service = createService(vi.fn());

    const bundles = await service.getBundlesInfo('550');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bundles).toEqual([
      {
        name: 'Left 4 Dead Bundle (2 игры)',
        originalPrice: 5800,
        finalPrice: 4350,
        discountPercent: 25,
        isFree: false,
        currency: 'KZT',
      },
      {
        name: 'Valve Complete Pack (20 игр)',
        originalPrice: 35900,
        finalPrice: 32310,
        discountPercent: 10,
        isFree: false,
        currency: 'KZT',
      },
      {
        name: 'Left 4 Dead 2 Deluxe Bundle (1 игра)',
        originalPrice: null,
        finalPrice: 5800,
        discountPercent: null,
        isFree: false,
        currency: 'KZT',
      },
    ]);
    vi.unstubAllGlobals();
  });

  it('обрезает название игры только у бандла с одной игрой', async () => {
    vi.stubGlobal('fetch', getFetchMock(browseResponse));
    const service = createService(vi.fn());

    const bundles = await service.getBundlesInfo('550', 'Left 4 Dead 2');

    expect(bundles.map((bundle) => bundle.name)).toEqual([
      'Left 4 Dead Bundle (2 игры)',
      'Valve Complete Pack (20 игр)',
      'Deluxe Bundle (1 игра)',
    ]);
    vi.unstubAllGlobals();
  });

  it('кэширует результат по региону: тот же cc не делает новый запрос, другой cc делает', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(browseResponse), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = createService(vi.fn());

    await service.getBundlesInfo('550');
    await service.getBundlesInfo('550');
    await service.getBundlesInfo('550', undefined, 'ru');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it('возвращает пустой список при ошибке запроса', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const service = createService(vi.fn());

    await expect(service.getBundlesInfo('550')).resolves.toEqual([]);
    vi.unstubAllGlobals();
  });

  it('возвращает пустой список, если элемент магазина не успешен', async () => {
    const failedResponse = {
      response: { store_items: [{ item_type: -1, id: 4294967295, success: 8 }] },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(failedResponse), { status: 200 })),
    );
    const service = createService(vi.fn());

    await expect(service.getBundlesInfo('550')).resolves.toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe('convertEditions', () => {
  const editions: EditionInfo[] = [
    {
      name: 'Базовая игра',
      originalPrice: null,
      finalPrice: 1000,
      discountPercent: null,
      isFree: false,
      currency: 'KZT',
    },
    {
      name: 'Free',
      originalPrice: null,
      finalPrice: 0,
      discountPercent: null,
      isFree: true,
      currency: 'KZT',
    },
  ];

  const options: SteamConversionOptions = {
    path: 'usd_bridge',
    targetCurrency: 'RUB',
    ratesSource: 'openexchangerates',
    extraPercent: 0,
  };

  it('path=converter: конвертирует по выбранному источнику конвертера', () => {
    const convertPrice = vi.fn().mockReturnValue(42);
    const service = createService(convertPrice as unknown as CurrencyService['convertPrice']);

    const converted = service.convertEditions(editions, { ...options, path: 'converter' });

    expect(convertPrice).toHaveBeenCalledTimes(1);
    expect(convertPrice).toHaveBeenCalledWith(1000, 'KZT', 'RUB', 'openexchangerates');
    expect(converted[0].convertedPrice).toBe(42);
    expect(converted[0].targetCurrency).toBe('RUB');
    expect(converted[1].convertedPrice).toBe(0);
  });

  it('path=steam: конвертирует по курсу Steam', () => {
    const convertPrice = vi.fn().mockReturnValue(7);
    const service = createService(convertPrice as unknown as CurrencyService['convertPrice']);

    const converted = service.convertEditions(editions, { ...options, path: 'steam' });

    expect(convertPrice).toHaveBeenCalledWith(1000, 'KZT', 'RUB', 'steam');
    expect(converted[0].convertedPrice).toBe(7);
  });

  it('path=usd_bridge: цена в долларах по Steam, затем покупка долларов по курсу конвертера', () => {
    const convertPrice = vi
      .fn()
      .mockReturnValueOnce(2) // KZT -> USD по Steam (паритет)
      .mockReturnValueOnce(100); // USD -> RUB по конвертеру (покупка $)
    const service = createService(convertPrice as unknown as CurrencyService['convertPrice']);

    const converted = service.convertEditions(editions, options);

    expect(convertPrice).toHaveBeenNthCalledWith(1, 1000, 'KZT', 'USD', 'steam');
    expect(convertPrice).toHaveBeenNthCalledWith(2, 2, 'USD', 'RUB', 'openexchangerates');
    expect(converted[0].convertedPrice).toBe(100);
  });

  it('ошибка конвертации даёт convertedPrice: null, форматтеры покажут только цену региона', () => {
    const convertPrice = vi.fn(() => {
      throw new Error('Курсы валют ещё не загружены');
    });
    const service = createService(convertPrice as unknown as CurrencyService['convertPrice']);

    const converted = service.convertEditions(editions, options);

    expect(converted[0].convertedPrice).toBeNull();
    expect(converted[0].finalPrice).toBe(1000);
    expect(converted[1].convertedPrice).toBe(0);
  });

  it('extraPercent увеличивает конвертированную цену, к бесплатным не применяется', () => {
    const convertPrice = vi.fn().mockReturnValue(100);
    const service = createService(convertPrice as unknown as CurrencyService['convertPrice']);

    const converted = service.convertEditions(editions, { ...options, extraPercent: 10 });

    expect(converted[0].convertedPrice).toBeCloseTo(110);
    expect(converted[0].extraPercent).toBe(10);
    expect(converted[1].convertedPrice).toBe(0);
  });

  it('процент указывается в подписи пути, а не в цене', () => {
    const service = createService(vi.fn() as unknown as CurrencyService['convertPrice']);

    expect(service.conversionNote({ ...options, extraPercent: 0 })).toBe(
      '_(цены: Steam → USD → OpenExchangeRates)_',
    );
    expect(service.conversionNote({ ...options, extraPercent: 2.5 })).toBe(
      '_(цены: Steam → USD → OpenExchangeRates + 2,5%)_',
    );
    expect(service.conversionNote({ ...options, path: 'converter', extraPercent: 10 })).toBe(
      '_(цены: по курсу OpenExchangeRates + 10%)_',
    );
  });

  it('совпадение валюты региона с целевой: convertedPrice = finalPrice без конвертации и процента', () => {
    const convertPrice = vi.fn();
    const service = createService(convertPrice as unknown as CurrencyService['convertPrice']);

    const rubEditions: EditionInfo[] = [
      {
        name: 'Стандарт',
        originalPrice: null,
        finalPrice: 999,
        discountPercent: null,
        isFree: false,
        currency: 'RUB',
      },
    ];
    const converted = service.convertEditions(rubEditions, { ...options, extraPercent: 10 });

    expect(convertPrice).not.toHaveBeenCalled();
    expect(converted[0].convertedPrice).toBe(999);
    // колонка конвертации не показывается
    expect(service.formatDlcTable(converted)).toContain('colspan="2"');
    expect(service.formatDlcTable(converted)).not.toContain('~');
  });
});

describe('formatDlcPages', () => {
  it('разбивает длинный список на валидные таблицы в пределах лимита', () => {
    const service = createService(vi.fn().mockReturnValue(100));
    const editions: EditionInfo[] = Array.from({ length: 30 }, (_, index) => ({
      name: `DLC-${index}: ${'DLC'.repeat(30)}`,
      originalPrice: null,
      finalPrice: 1000,
      discountPercent: null,
      isFree: false,
      currency: 'KZT',
    }));
    const converted = service.convertEditions(editions, {
      path: 'converter',
      targetCurrency: 'RUB',
      ratesSource: 'openexchangerates',
      extraPercent: 0,
    });

    const pages = service.formatDlcPages(converted, 500);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages.every((page) => page.length <= 500)).toBe(true);
    expect(pages.every((page) => page.includes('<h4>DLC</h4>'))).toBe(true);
    expect(pages.every((page) => page.includes('</table>'))).toBe(true);
    for (let index = 0; index < editions.length; index++) {
      expect(pages.filter((page) => page.includes(`DLC-${index}: `))).toHaveLength(1);
    }
  });
});

describe('кэш цен', () => {
  const appDetailsResponse = (appId: string, overrides: Record<string, unknown> = {}) => ({
    [appId]: {
      success: true,
      data: {
        name: `Game ${appId}`,
        is_free: false,
        header_image: 'https://example.com/header.jpg',
        supported_languages: 'Русский',
        release_date: { coming_soon: false, date: '12 марта 2026' },
        package_groups: [
          {
            name: 'Purchase Options',
            title: 'Купить',
            subs: [
              {
                option_text: `Game ${appId} — Стандартное издание`,
                price_in_cents_with_discount: 340000,
              },
            ],
          },
        ],
        ...overrides,
      },
    },
  });

  const stubAppDetailsFetch = (
    overrides: Record<string, unknown> = {},
  ): ReturnType<typeof vi.fn> => {
    const fetchMock = vi.fn((url: string | URL | Request) => {
      const appId = new URL(String(url)).searchParams.get('appids') ?? '';
      return Promise.resolve(
        new Response(JSON.stringify(appDetailsResponse(appId, overrides)), { status: 200 }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  /** Часы с авто-шагом 2 сек на вызов: throttle не спит, кэш в пределах теста свежий */
  const setupClock = () => {
    let now = 1_000_000_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      now += 2000;
      return now;
    });
    return {
      advance: (ms: number) => {
        now += ms;
      },
    };
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('языковая поддержка', () => {
    /** Данные реальных ответов Steam: имя языка + звёздочка полной поддержки (интерфейс и озвучка) */
    it.each([
      [
        'озвучка и текст по звёздочке (Cyberpunk 2077)',
        'Russian<strong>*</strong>, English<br><strong>*</strong>languages with full audio support',
        true,
        true,
      ],
      [
        'только текст — звёздочки нет (Cities: Skylines)',
        'English, French, German, Russian, Korean',
        true,
        false,
      ],
      ['русского в списке нет', 'English, French, German', false, false],
      ['Belarusian — не русский', 'Belarusian, English', false, false],
      ['белорусский — не русский', 'белорусский, русский<strong>*</strong>', true, true],
      [
        'звёздочка у другого языка (Dota 2)',
        'English<strong>*</strong>, Russian, Korean<strong>*</strong><br><strong>*</strong>languages with full audio support',
        true,
        false,
      ],
    ])('%s', async (_label, languages, hasText, hasVoice) => {
      setupClock();
      stubAppDetailsFetch({ supported_languages: languages });
      const service = createService(vi.fn());

      const info = await service.getGameInfo('550');

      expect(info.hasRussianText).toBe(hasText);
      expect(info.hasRussianVoice).toBe(hasVoice);
    });
  });

  it('getGameInfo кэшируется по appId и региону', async () => {
    setupClock();
    const fetchMock = stubAppDetailsFetch();
    const service = createService(vi.fn());

    await service.getGameInfo('550');
    await service.getGameInfo('550');
    await service.getGameInfo('550', 'ru');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('getGameInfo повторно ходит в Steam после истечения TTL', async () => {
    const clock = setupClock();
    const fetchMock = stubAppDetailsFetch();
    const service = createService(vi.fn());

    await service.getGameInfo('550');
    clock.advance(11 * 60 * 1000);
    await service.getGameInfo('550');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('кэш вытесняет самые старые записи при переполнении', async () => {
    setupClock();
    const fetchMock = stubAppDetailsFetch();
    const service = createService(vi.fn());

    await service.getGameInfo('550');
    await service.getGameInfo('551');
    await service.getGameInfo('552');
    await service.getGameInfo('550');

    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('getDlcInfo кэшируется по списку id и региону', async () => {
    setupClock();
    const fetchMock = stubAppDetailsFetch({
      price_overview: { currency: 'KZT', initial: 400000, final: 340000, discount_percent: 15 },
    });
    const service = createService(vi.fn());

    const first = await service.getDlcInfo([1, 2], 'Game 1', undefined, 'kz');
    const second = await service.getDlcInfo([1, 2], 'Game 1', undefined, 'kz');
    await service.getDlcInfo([1, 2], 'Game 1', undefined, 'ru');

    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('getDlcInfo не кэширует неполный список, если часть запросов упала', async () => {
    setupClock();
    const overrides = {
      price_overview: { currency: 'KZT', initial: 400000, final: 340000, discount_percent: 15 },
    };
    const respondWithDlc = (url: string | URL | Request) => {
      const appId = new URL(String(url)).searchParams.get('appids') ?? '';
      return Promise.resolve(
        new Response(JSON.stringify(appDetailsResponse(appId, overrides)), { status: 200 }),
      );
    };
    const fetchMock = vi.fn((url: string | URL | Request) =>
      new URL(String(url)).searchParams.get('appids') === '2'
        ? Promise.resolve(new Response('<html>Too many requests</html>', { status: 429 }))
        : respondWithDlc(url),
    );
    vi.stubGlobal('fetch', fetchMock);
    const service = createService(vi.fn());

    const partial = await service.getDlcInfo([1, 2], 'Game 1', undefined, 'kz');

    expect(partial).toHaveLength(1);
    expect(service.getCachedDlc([1, 2], 'kz')).toBeNull();

    // следующий запрос снова идёт в Steam и, когда всё получилось, попадает в кэш
    fetchMock.mockImplementation(respondWithDlc);
    const complete = await service.getDlcInfo([1, 2], 'Game 1', undefined, 'kz');

    expect(complete).toHaveLength(2);
    expect(service.getCachedDlc([1, 2], 'kz')).toEqual(complete);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('getDlcInfo при попадании в кэш не дёргает прогресс', async () => {
    setupClock();
    stubAppDetailsFetch({
      price_overview: { currency: 'KZT', initial: 400000, final: 340000, discount_percent: 15 },
    });
    const service = createService(vi.fn());
    const onProgress = vi.fn().mockResolvedValue(undefined);

    await service.getDlcInfo([1], 'Game 1');
    await service.getDlcInfo([1], 'Game 1', onProgress, 'kz');

    expect(onProgress).not.toHaveBeenCalled();
  });

  it('getCachedDlc отдаёт кэш без запросов и null при промахе или после TTL', async () => {
    const clock = setupClock();
    const fetchMock = stubAppDetailsFetch({
      price_overview: { currency: 'KZT', initial: 400000, final: 340000, discount_percent: 15 },
    });
    const service = createService(vi.fn());

    expect(service.getCachedDlc([1], 'kz')).toBeNull();

    const cached = await service.getDlcInfo([1], 'Game 1', undefined, 'kz');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(service.getCachedDlc([1], 'kz')).toEqual(cached);
    expect(service.getCachedDlc([], 'kz')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    clock.advance(11 * 60 * 1000);
    expect(service.getCachedDlc([1], 'kz')).toBeNull();
  });
});

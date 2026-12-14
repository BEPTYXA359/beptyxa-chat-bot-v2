import type { ImageAsset } from '../../shared/image-renderer/image-renderer.types';
import { logger } from '../../shared/logger';
import { TtlCache } from '../../shared/utils/ttl-cache.util';

const HERO_FETCH_TIMEOUT_MS = 10_000;
const HERO_MAX_BYTES = 5 * 1024 * 1024;
const HERO_CACHE_TTL_MS = 60 * 60 * 1000;
/** Сколько помнить неудачу — иначе каждая карточка той же игры ждёт таймаут */
const HERO_FAILURE_TTL_MS = 5 * 60 * 1000;
const HERO_CACHE_MAX_ENTRIES = 10;

/**
 * header_image из appdetails выглядит как
 * …/store_item_assets/steam/apps/<appId>/<хэш>/header.jpg?t=…, а ассеты библиотеки
 * лежат в каталоге игры без хэша — каталог и берём из этого адреса
 */
const STEAM_ASSETS_URL_REGEX =
  /^(https?:\/\/[^/]+\/store_item_assets\/steam\/apps\/\d+)\/(?:[0-9a-f]{8,}\/)?header\.jpg(?:\?.*)?$/i;

/** Обложка из библиотеки Steam: крупный фон без логотипа и логотип отдельным файлом */
export interface LayeredHeroImage {
  background: ImageAsset;
  logo: ImageAsset;
}

export type SteamHeroImage = ImageAsset | LayeredHeroImage;

export const isLayeredHeroImage = (hero: SteamHeroImage): hero is LayeredHeroImage =>
  'logo' in hero;

const isImageMimeType = (value: string | undefined): value is ImageAsset['mimeType'] =>
  value === 'image/jpeg' || value === 'image/png' || value === 'image/webp';

const fetchImage = async (url: string, signal: AbortSignal): Promise<ImageAsset> => {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (!isImageMimeType(mimeType)) {
    throw new Error(`Неподдерживаемый тип обложки: ${mimeType ?? 'не указан'}`);
  }

  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > HERO_MAX_BYTES) {
    throw new Error('Обложка превышает 5 MiB');
  }

  const data = Buffer.from(await response.arrayBuffer());
  if (data.byteLength > HERO_MAX_BYTES) throw new Error('Обложка превышает 5 MiB');
  return { data, mimeType };
};

/** Первая удачно скачанная картинка из вариантов — от крупных к заведомо существующим */
const fetchFirst = async (urls: string[], signal: AbortSignal): Promise<ImageAsset> => {
  let lastError: unknown;
  for (const url of urls) {
    try {
      return await fetchImage(url, signal);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
};

/**
 * header_2x — HD-вариант header.jpg из appdetails (920×430 вместо 460×215),
 * лежит по тому же пути; undefined — у URL неожиданный формат, пробовать нечего
 */
const toHeader2xUrl = (headerUrl: string): string | undefined =>
  /header\.jpg(?:\?.*)?$/i.test(headerUrl)
    ? headerUrl.replace(/header\.jpg/i, 'header_2x.jpg')
    : undefined;

/** Обложка для Steam-карточки: крупная из библиотеки Steam, если она есть, иначе header из appdetails */
export class SteamHeroService {
  private readonly heroes = new TtlCache<SteamHeroImage>(HERO_CACHE_TTL_MS, HERO_CACHE_MAX_ENTRIES);
  private readonly failures = new TtlCache<true>(HERO_FAILURE_TTL_MS, HERO_CACHE_MAX_ENTRIES);

  /** undefined — обложки нет или она не загрузилась; карточка рисуется с плейсхолдером */
  public async get(headerUrl: string | null): Promise<SteamHeroImage | undefined> {
    if (!headerUrl) return undefined;

    const cachedHero = this.heroes.get(headerUrl);
    if (cachedHero) return cachedHero;
    if (this.failures.get(headerUrl)) return undefined;

    const hero = await this.load(headerUrl);
    if (hero) this.heroes.set(headerUrl, hero);
    else this.failures.set(headerUrl, true);
    return hero;
  }

  private async load(headerUrl: string): Promise<SteamHeroImage | undefined> {
    // один дедлайн на все попытки
    const signal = AbortSignal.timeout(HERO_FETCH_TIMEOUT_MS);
    try {
      const assetsUrl = STEAM_ASSETS_URL_REGEX.exec(headerUrl)?.[1];
      if (assetsUrl) {
        try {
          // library_hero — уже самый крупный ассет библиотеки, 2x-варианта у него нет
          const [background, logo] = await Promise.all([
            fetchImage(`${assetsUrl}/library_hero.jpg`, signal),
            fetchFirst([`${assetsUrl}/logo2x.png`, `${assetsUrl}/logo.png`], signal),
          ]);
          return { background, logo };
        } catch (error) {
          logger.warn({ err: error, headerUrl }, 'Нет крупной обложки из библиотеки Steam');
        }
      }
      const header2xUrl = toHeader2xUrl(headerUrl);
      return await (header2xUrl
        ? fetchFirst([header2xUrl, headerUrl], signal)
        : fetchImage(headerUrl, signal));
    } catch (error) {
      logger.warn({ err: error, url: headerUrl }, 'Не удалось загрузить обложку Steam-карточки');
      return undefined;
    }
  }
}

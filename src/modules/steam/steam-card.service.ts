import type { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import type { HtmlImageLayout } from '../../shared/image-renderer/image-renderer.types';
import { logger } from '../../shared/logger';
import type { SteamHeroImage, SteamHeroService } from './steam-hero.service';
import type { SteamService } from './steam.service';
import type { ConvertedEdition, SteamConversionOptions } from './steam.types';
import { buildSteamCardHtml, cardWidth } from './steam-card.template';

type GameInfo = Awaited<ReturnType<SteamService['getGameInfo']>>;

export interface SteamCardInput {
  info: GameInfo;
  editions: ConvertedEdition[];
  subscriptions: ConvertedEdition[];
  bundles: ConvertedEdition[];
  /** DLC для карточки — все целиком; что не влезло, уходит таблицей следом (dlcHiddenCount) */
  dlc?: ConvertedEdition[];
  options: SteamConversionOptions;
}

export interface SteamCardRenderResult {
  image: Buffer;
  /** Сколько DLC не поместились на карточку — показаны примечанием «…и ещё N» */
  dlcHiddenCount: number;
}

/** То, что уходит в шаблон: карточка плюс уже загруженная обложка и разложенные по колонкам DLC */
export type SteamCardHtmlInput = Omit<SteamCardInput, 'dlc'> & {
  hero?: SteamHeroImage;
  /** DLC в колонке справа; пусто — карточка в одну колонку */
  dlcMain?: ConvertedEdition[];
  /** Что не влезло в колонку справа — продолжение списка на всю ширину под обеими колонками */
  dlcBand?: { left: ConvertedEdition[]; right: ConvertedEdition[] };
  dlcHiddenCount: number;
  /** Раскладка для замера: колонки не дотягиваются друг до друга — видна естественная высота каждой */
  measure?: boolean;
};

/**
 * Telegram хранит фото не крупнее 2560 px по длинной стороне — что длиннее, ужмёт.
 * Масштаб рендера подбирается так, чтобы длинная сторона PNG упиралась в этот предел:
 * у невысокой карточки это ширина, у высокой — высота. Выше 2560 карточку не собираем —
 * масштаб упал бы ниже 1x, карточка теряла бы резкость без пользы.
 */
const TELEGRAM_PHOTO_MAX_DIMENSION = 2560;
const CARD_TARGET_HEIGHT = TELEGRAM_PHOTO_MAX_DIMENSION;
/** Лимит Telegram на фото 10 МБ; с запасом — перерендер в 1x, если PNG подошёл близко */
const RENDER_MAX_BYTES = 9 * 1024 * 1024;
/** Больше этого числа позиций DLC заведомо не влезет — измеряем только первые */
const DLC_MEASURE_LIMIT = 200;
/** Запас на округление высоты до целых пикселей при скриншоте */
const CARD_HEIGHT_SAFETY_PX = 4;
/** Поля карточки — сверху и снизу по столько */
const CARD_PADDING_PX = 32;
/**
 * Хвост списка короче остаётся в правой колонке: панель продолжения из одной-трёх строк
 * выглядит случайной, а левая колонка до низа правой и так дотягивается
 */
const MIN_BAND_ROWS = 4;
const DLC_ROWS_SELECTOR = '.dlc-section .price-row';
const DLC_MAIN_SELECTORS = ['.col-main', '.dlc-main', '.dlc-main .panel-footer'];
const DLC_BAND_SELECTORS = ['.dlc-band', '.band-col'];

/** Строка-заглушка в конце списка при замере: у последней строки списка нет нижних полей и рамки, и настоящая строка на её месте замерилась бы ниже */
const SENTINEL_ROW: ConvertedEdition = {
  name: '',
  originalPrice: null,
  finalPrice: 0,
  discountPercent: null,
  isFree: true,
  currency: '',
  convertedPrice: null,
  targetCurrency: '',
  extraPercent: 0,
};

/** Как разложены DLC по карточке */
interface CardLayout {
  dlcMain?: ConvertedEdition[];
  dlcBand?: { left: ConvertedEdition[]; right: ConvertedEdition[] };
  dlcHiddenCount: number;
}

interface FittedCard {
  layout: CardLayout;
  /** Высота карточки — по ней подбирается масштаб рендера */
  height: number;
}

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** prefix[n] — сумма первых n значений */
const prefixSums = (values: number[]): number[] => {
  const prefix = [0];
  for (const value of values) prefix.push(prefix[prefix.length - 1] + value);
  return prefix;
};

/** Наибольшее число от 0 до max, для которого высота всё ещё укладывается в лимит; высота должна расти с числом */
const countUpTo = (heightFor: (count: number) => number, limit: number, max: number): number => {
  let count = 0;
  while (count < max && heightFor(count + 1) <= limit) count += 1;
  return count;
};

/** Первая половина строк — в левую колонку продолжения, вторая — в правую */
const splitBand = (rows: ConvertedEdition[], count: number): CardLayout['dlcBand'] => {
  const half = Math.ceil(count / 2);
  return { left: rows.slice(0, half), right: rows.slice(half, count) };
};

/**
 * Масштаб, при котором длинная сторона PNG — ровно предел Telegram; у невысокой
 * карточки длинная сторона — ширина. Карточку выше предела Telegram ужмёт и так — её считаем в 1x
 */
const renderScale = (height: number, width: number): number => {
  const longSide = Math.max(width, Math.floor(height));
  if (longSide > TELEGRAM_PHOTO_MAX_DIMENSION) return 1;
  return Math.min(2, (TELEGRAM_PHOTO_MAX_DIMENSION - 1) / longSide);
};

/** Ширина следует раскладке: карточка с колонкой DLC широкая, без неё — узкая */
const widthOf = (layout: Pick<CardLayout, 'dlcMain'>): number =>
  cardWidth(Boolean(layout.dlcMain?.length));

export class SteamCardService {
  constructor(
    private readonly renderer: Pick<HtmlImageRenderer, 'render' | 'layout'>,
    private readonly steam: SteamService,
    private readonly heroService: Pick<SteamHeroService, 'get'>,
  ) {}

  public async render(input: SteamCardInput): Promise<SteamCardRenderResult> {
    const hero = await this.heroService.get(input.info.headerImage);
    const { layout, height } = await this.fitDlc(input, hero);
    const html = this.buildHtml(input, hero, layout);
    const width = widthOf(layout);
    const deviceScaleFactor = renderScale(height, width);
    let image = await this.renderer.render({ html, width, deviceScaleFactor });
    if (deviceScaleFactor > 1 && image.byteLength > RENDER_MAX_BYTES) {
      logger.warn(
        { gameName: input.info.gameName, byteLength: image.byteLength },
        'PNG карточки подошёл близко к лимиту Telegram на фото — перерендер в 1x',
      );
      image = await this.renderer.render({ html, width });
    }
    return { image, dlcHiddenCount: layout.dlcHiddenCount };
  }

  /**
   * Решает, как разложить DLC по двум колонкам, чтобы карточка уложилась в целевую высоту:
   * 1. всё в колонке справа, если там помещается;
   * 2. иначе справа — столько, чтобы колонка кончалась вместе с левой, остальное —
   *    в продолжение на всю ширину под ними;
   * 3. что не влезло и туда — таблицей следом.
   * Высота строки не зависит от остальных, поэтому один замер даёт точную высоту любого набора строк.
   */
  private async fitDlc(
    input: SteamCardInput,
    hero: SteamHeroImage | undefined,
  ): Promise<FittedCard> {
    const all = input.dlc ?? [];
    if (all.length === 0) {
      const { height } = await this.measure(input, hero, { dlcHiddenCount: 0 });
      return { layout: { dlcHiddenCount: 0 }, height };
    }

    // замеряем всё в правой колонке: заодно видно, сколько в ней занимают строки и всё остальное
    const measured = all.slice(0, DLC_MEASURE_LIMIT);
    const probe = await this.measure(
      input,
      hero,
      { dlcMain: [...measured, SENTINEL_ROW], dlcHiddenCount: 1, measure: true },
      DLC_MAIN_SELECTORS,
    );
    const [leftHeight = 0, mainPanelHeight = 0, footerHeight = 0] = probe.extraHeights;
    const heights = probe.itemHeights.slice(0, -1);
    const rowsPrefix = prefixSums(heights);
    // панель без строк: заголовок, подписи колонок и поля; когда список уходит в продолжение,
    // итог и примечание перебираются туда — тогда панель ровно такая
    const barePanelHeight = mainPanelHeight - sum(probe.itemHeights) - footerHeight;
    const mainHeight = (count: number): number =>
      barePanelHeight + footerHeight + rowsPrefix[count];
    const mainRowsHeight = (count: number): number => barePanelHeight + rowsPrefix[count];
    const budget = CARD_TARGET_HEIGHT - CARD_HEIGHT_SAFETY_PX - 2 * CARD_PADDING_PX;
    /** Правая колонка заполняется до предела карточки — продолжению не хватило места */
    const fillMainToBudget = (): FittedCard => {
      const count = countUpTo(mainHeight, budget, measured.length);
      return {
        layout: { dlcMain: measured.slice(0, count), dlcHiddenCount: all.length - count },
        height: 2 * CARD_PADDING_PX + mainHeight(count),
      };
    };

    // всё помещается рядом с игрой; не поместилось меньше MIN_BAND_ROWS — тоже оставляем:
    // левая колонка чуть дотянется до правой, это лучше панели продолжения из пары строк
    const fitsBeside = countUpTo(mainRowsHeight, leftHeight, measured.length);
    if (
      measured.length - fitsBeside < MIN_BAND_ROWS &&
      mainHeight(measured.length) <= Math.max(leftHeight, budget)
    ) {
      return {
        layout: { dlcMain: measured, dlcHiddenCount: all.length - measured.length },
        // с заглушкой и примечанием — верхняя оценка высоты готовой карточки
        height: probe.height,
      };
    }
    if (fitsBeside === 0) return fillMainToBudget();

    // прикидываем продолжение со всеми оставшимися строками — заодно видно, сколько оно занимает без строк
    const restRows = measured.slice(fitsBeside);
    const restHeights = heights.slice(fitsBeside);
    const restPrefix = prefixSums(restHeights);
    const bandProbe = await this.measure(
      input,
      hero,
      {
        dlcMain: measured.slice(0, fitsBeside),
        dlcBand: splitBand(restRows, restRows.length),
        dlcHiddenCount: 1,
        measure: true,
      },
      DLC_BAND_SELECTORS,
    );
    const [bandPanelHeight = 0, bandLeftHeight = 0, bandRightHeight = 0] = bandProbe.extraHeights;
    const bandChrome = bandPanelHeight - Math.max(bandLeftHeight, bandRightHeight);
    // отступ продолжения от колонок — вне рамки панели
    const bandGap = bandProbe.height - 2 * CARD_PADDING_PX - leftHeight - bandPanelHeight;
    const bandHeight = (count: number): number => {
      const half = Math.ceil(count / 2);
      return bandChrome + Math.max(restPrefix[half], restPrefix[count] - restPrefix[half]);
    };
    const bandCount = countUpTo(bandHeight, budget - leftHeight - bandGap, restRows.length);
    if (bandCount < MIN_BAND_ROWS) return fillMainToBudget();

    return {
      layout: {
        dlcMain: measured.slice(0, fitsBeside),
        dlcBand: splitBand(restRows, bandCount),
        dlcHiddenCount: all.length - fitsBeside - bandCount,
      },
      height: 2 * CARD_PADDING_PX + leftHeight + bandGap + bandHeight(bandCount),
    };
  }

  /** Замер карточки с данным расположением DLC; extraSelectors — элементы, чья высота нужна помимо строк */
  private measure(
    input: SteamCardInput,
    hero: SteamHeroImage | undefined,
    layout: CardLayout & Pick<SteamCardHtmlInput, 'measure'>,
    extraSelectors: string[] = [],
  ): Promise<HtmlImageLayout> {
    return this.renderer.layout({
      html: this.buildHtml(input, hero, layout),
      width: widthOf(layout),
      itemsSelector: DLC_ROWS_SELECTOR,
      extraSelectors,
    });
  }

  private buildHtml(
    input: SteamCardInput,
    hero: SteamHeroImage | undefined,
    layout: CardLayout & Pick<SteamCardHtmlInput, 'measure'>,
  ): string {
    const { info, editions, subscriptions, bundles, options } = input;
    return buildSteamCardHtml(
      { info, editions, subscriptions, bundles, options, hero, ...layout },
      this.steam,
    );
  }
}

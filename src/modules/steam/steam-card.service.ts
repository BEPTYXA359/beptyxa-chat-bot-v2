import type { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import type { SteamHeroImage, SteamHeroService } from './steam-hero.service';
import type { SteamService } from './steam.service';
import type { ConvertedEdition, SteamConversionOptions } from './steam.types';
import { buildSteamCardHtml } from './steam-card.template';

type GameInfo = Awaited<ReturnType<SteamService['getGameInfo']>>;

export interface SteamCardInput {
  info: GameInfo;
  editions: ConvertedEdition[];
  subscriptions: ConvertedEdition[];
  bundles: ConvertedEdition[];
  /** DLC для секции на самой карточке — все целиком, лишние по высоте уходят в dlcHiddenCount */
  dlc?: ConvertedEdition[];
  options: SteamConversionOptions;
}

export interface SteamCardRenderResult {
  image: Buffer;
  /** Сколько DLC не поместились на карточку по высоте — показаны примечанием «…и ещё N» */
  dlcHiddenCount: number;
}

/** То, что уходит в шаблон: карточка плюс уже загруженная обложка и число скрытых DLC */
export interface SteamCardHtmlInput extends SteamCardInput {
  hero?: SteamHeroImage;
  dlcHiddenCount: number;
}

const CARD_WIDTH = 1200;
/** Telegram отклоняет фото, у которого ширина + высота больше 10000 */
const TELEGRAM_PHOTO_MAX_DIMENSION_SUM = 10_000;
const CARD_MAX_HEIGHT = TELEGRAM_PHOTO_MAX_DIMENSION_SUM - CARD_WIDTH;
/** Запас на округление высоты до целых пикселей при скриншоте */
const CARD_HEIGHT_SAFETY_PX = 4;
/** Больше этого числа строк на карточку заведомо не влезет — измеряем только первые */
const DLC_MEASURE_LIMIT = 200;
const DLC_ROWS_SELECTOR = '.dlc-section .price-row';

export class SteamCardService {
  constructor(
    private readonly renderer: Pick<HtmlImageRenderer, 'render' | 'layout'>,
    private readonly steam: SteamService,
    private readonly heroService: Pick<SteamHeroService, 'get'>,
  ) {}

  public async render(input: SteamCardInput): Promise<SteamCardRenderResult> {
    const hero = await this.heroService.get(input.info.headerImage);
    const fitted = await this.fitDlc(input, hero);
    const image = await this.renderer.render({
      html: buildSteamCardHtml({ ...input, ...fitted, hero }, this.steam),
      width: CARD_WIDTH,
    });
    return { image, dlcHiddenCount: fitted.dlcHiddenCount };
  }

  /**
   * Оставляет в DLC-секции первые строки, с которыми карточка укладывается в лимит высоты.
   * Строки не влияют на высоту друг друга, поэтому хватает одного замера: высота без строк
   * плюс строки по очереди, пока есть место.
   */
  private async fitDlc(
    input: SteamCardInput,
    hero: SteamHeroImage | undefined,
  ): Promise<Pick<SteamCardHtmlInput, 'dlc' | 'dlcHiddenCount'>> {
    const all = input.dlc ?? [];
    if (all.length === 0) return { dlcHiddenCount: 0 };

    const measured = all.slice(0, DLC_MEASURE_LIMIT);
    // замер с примечанием «…и ещё N»: когда что-то не влезло, оно тоже занимает место
    const { height, itemHeights } = await this.renderer.layout({
      html: buildSteamCardHtml({ ...input, hero, dlc: measured, dlcHiddenCount: 1 }, this.steam),
      width: CARD_WIDTH,
      itemsSelector: DLC_ROWS_SELECTOR,
    });
    const budget = CARD_MAX_HEIGHT - CARD_HEIGHT_SAFETY_PX;
    if (height <= budget && measured.length === all.length) return { dlc: all, dlcHiddenCount: 0 };

    const fixedHeight = height - itemHeights.reduce((sum, rowHeight) => sum + rowHeight, 0);
    let usedByRows = 0;
    let shownCount = 0;
    for (const rowHeight of itemHeights) {
      if (fixedHeight + usedByRows + rowHeight > budget) break;
      usedByRows += rowHeight;
      shownCount += 1;
    }
    return { dlc: all.slice(0, shownCount), dlcHiddenCount: all.length - shownCount };
  }
}

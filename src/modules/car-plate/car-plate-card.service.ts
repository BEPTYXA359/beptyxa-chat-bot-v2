import type { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import { pngHeight, renderScaleFor } from '../../shared/image-renderer/telegram-photo.util';
import { splitIntoSheets, type PlateCardData } from './car-plate-card.layout';
import { buildSheetHtml, sheetWidth } from './car-plate-card.template';

export class CarPlateCardService {
  constructor(private readonly renderer: Pick<HtmlImageRenderer, 'render'>) {}

  /** Картинки с номерами: на каждой до шести колонок по шесть карточек */
  public async render(plates: PlateCardData[]): Promise<Buffer[]> {
    const images: Buffer[] = [];
    for (const columns of splitIntoSheets(plates)) {
      images.push(await this.renderSheet(columns));
    }
    return images;
  }

  /**
   * Масштаб подбирается так, чтобы длинная сторона PNG упиралась в предел Telegram.
   * Высота заранее не известна — имена переносятся по-разному, — поэтому сначала считаем
   * от ширины, а лист выше предела (длинные имена) перерисовываем с меньшим масштабом.
   */
  private async renderSheet(columns: PlateCardData[][]): Promise<Buffer> {
    const html = buildSheetHtml(columns);
    const width = sheetWidth(columns.length);
    const deviceScaleFactor = renderScaleFor(width);
    const image = await this.renderer.render({ html, width, deviceScaleFactor });

    const height = pngHeight(image) / deviceScaleFactor;
    const fittedScale = renderScaleFor(height);
    if (fittedScale >= deviceScaleFactor) return image;
    return this.renderer.render({ html, width, deviceScaleFactor: fittedScale });
  }
}

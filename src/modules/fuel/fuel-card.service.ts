import type { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import { renderScale } from '../../shared/image-renderer/telegram-photo.util';
import {
  buildFuelChangesCardHtml,
  buildFuelPricesCardHtml,
  FUEL_CARD_WIDTH,
} from './fuel-card.template';
import type { FuelPrices } from './fuel.types';

export { FUEL_CARD_WIDTH };

export class FuelCardService {
  constructor(private readonly renderer: Pick<HtmlImageRenderer, 'render' | 'layout'>) {}

  renderPrices(prices: FuelPrices): Promise<Buffer> {
    return this.render(buildFuelPricesCardHtml(prices), '.fuel-price-cell');
  }

  renderChanges(prices: FuelPrices): Promise<Buffer> {
    return this.render(buildFuelChangesCardHtml(prices), '.fuel-change-row');
  }

  private async render(html: string, itemsSelector: string): Promise<Buffer> {
    const { height } = await this.renderer.layout({ html, width: FUEL_CARD_WIDTH, itemsSelector });
    return this.renderer.render({
      html,
      width: FUEL_CARD_WIDTH,
      deviceScaleFactor: renderScale(height, FUEL_CARD_WIDTH),
    });
  }
}

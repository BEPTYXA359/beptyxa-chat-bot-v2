import { describe, expect, it, vi } from 'vitest';
import { FuelCardService, FUEL_CARD_WIDTH } from './fuel-card.service';
import { buildFuelPrices } from './fuel.service';
import { change, snapshot } from './fuel.fixtures';

const prices = () =>
  buildFuelPrices(
    snapshot({ hasChanges: true, changes: [change({ fuelKey: '92_ecto', delta: 0.5 })] }),
    new Map(),
  );

const createService = (height = 700) => {
  const render = vi.fn().mockResolvedValue(Buffer.from('png'));
  const layout = vi.fn().mockResolvedValue({ height, itemHeights: [], extraHeights: [] });
  const service = new FuelCardService({ render, layout });
  return { service, render, layout };
};

describe('FuelCardService', () => {
  it('рендерит цены в фиксированной ширине с масштабом для Telegram', async () => {
    const { service, render, layout } = createService();

    const image = await service.renderPrices(prices());

    expect(image).toEqual(Buffer.from('png'));
    expect(layout.mock.calls[0][0]).toEqual(
      expect.objectContaining({ width: FUEL_CARD_WIDTH, itemsSelector: '.fuel-price-cell' }),
    );
    expect(render.mock.calls[0][0]).toEqual(
      expect.objectContaining({ width: FUEL_CARD_WIDTH, deviceScaleFactor: 2 }),
    );
    expect(render.mock.calls[0][0].html).toContain('data-price-board="lukoil"');
  });

  it('рендерит изменения и не увеличивает карточку выше предела Telegram', async () => {
    const { service, render, layout } = createService(3000);

    await service.renderChanges(prices());

    expect(layout.mock.calls[0][0].html).toContain('Цены на топливо выросли');
    expect(render.mock.calls[0][0]).toEqual(
      expect.objectContaining({ width: FUEL_CARD_WIDTH, deviceScaleFactor: 1 }),
    );
  });
});

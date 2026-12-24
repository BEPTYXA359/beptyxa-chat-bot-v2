import { afterAll, describe, expect, it } from 'vitest';
import { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import { FuelCardService } from './fuel-card.service';
import { buildFuelPricesCardHtml, FUEL_CARD_WIDTH } from './fuel-card.template';
import { buildFuelPrices } from './fuel.service';
import { change, snapshot } from './fuel.fixtures';
import { fuelChangeKey } from './fuel.types';

const pngSize = (png: Buffer) => ({
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
});

describe('FuelCardService — реальный рендер', () => {
  const renderer = new HtmlImageRenderer(0);
  const service = new FuelCardService(renderer);

  afterAll(async () => {
    await renderer.close();
  });

  const prices = buildFuelPrices(
    snapshot({
      hasChanges: true,
      changes: [
        change({ fuelKey: '92_ecto', delta: 0.5 }),
        change({ network: 'tatneft', fuelKey: '95', delta: -0.25 }),
      ],
    }),
    new Map([
      [
        fuelChangeKey('lukoil', '92_ecto'),
        { delta: 0.5, at: new Date('2026-12-19T06:00:00.000Z') },
      ],
    ]),
  );

  it.each([
    ['цены', () => service.renderPrices(prices)],
    ['изменения', () => service.renderChanges(prices)],
  ])('создаёт читаемый PNG: %s', async (_name, render) => {
    const image = await render();
    const { width, height } = pngSize(image);

    expect(image.subarray(1, 4).toString()).toBe('PNG');
    expect(width).toBeGreaterThanOrEqual(2000);
    expect(Math.max(width, height)).toBeLessThanOrEqual(2561);
    expect(height).toBeGreaterThan(300);
  });

  it('не переносит стрелку дельты отдельно от числа', async () => {
    const { itemHeights } = await renderer.layout({
      html: buildFuelPricesCardHtml(prices),
      width: FUEL_CARD_WIDTH,
      itemsSelector: '.fuel-price-delta',
    });

    expect(itemHeights).toHaveLength(2);
    expect(itemHeights.every((height) => height <= 20)).toBe(true);
  });
});

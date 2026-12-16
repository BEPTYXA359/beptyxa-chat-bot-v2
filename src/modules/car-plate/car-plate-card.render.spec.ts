import { afterAll, describe, expect, it } from 'vitest';
import { HtmlImageRenderer } from '../../shared/image-renderer/html-image.renderer';
import {
  TELEGRAM_PHOTO_MAX_DIMENSION,
  renderScaleFor,
} from '../../shared/image-renderer/telegram-photo.util';
import { CarPlateCardService } from './car-plate-card.service';
import { sheetWidth } from './car-plate-card.template';

/** Реальный рендер в Chromium: проверяем число колонок, экранирование и лимиты фото Telegram */
describe('CarPlateCardService — реальный рендер', () => {
  const renderer = new HtmlImageRenderer(0);
  /** HTML последней отрисованной картинки — по нему смотрим, как легли колонки */
  const rendered: string[] = [];
  const service = new CarPlateCardService({
    render: (call) => {
      rendered.push(call.html);
      return renderer.render(call);
    },
  });

  afterAll(async () => {
    await renderer.close();
  });

  const plates = (count: number, name = 'Витя') =>
    Array.from({ length: count }, (_, index) => ({
      plate: ['М777ММ77', 'А123ВС777', 'О517ХЖ'][index % 3],
      name,
    }));

  const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });
  const longSide = (png: Buffer): number => Math.max(pngSize(png).width, pngSize(png).height);
  const columnCount = (): number => (rendered.at(-1)?.match(/class="col"/g) ?? []).length;
  const cardCount = (): number => (rendered.at(-1)?.match(/class="card"/g) ?? []).length;

  it('один номер — одна колонка, карточка в готовой картинке 1200 px', async () => {
    const [image] = await service.render(plates(1));

    expect(columnCount()).toBe(1);
    expect(pngSize(image).width).toBe(sheetWidth(1) * renderScaleFor(sheetWidth(1)));
    expect(pngSize(image).width).toBeGreaterThan(1200);
    expect(longSide(image)).toBeLessThan(TELEGRAM_PHOTO_MAX_DIMENSION);
  });

  it('колонки добавляются равномерно, карточек на картинке не больше лимита', async () => {
    await service.render(plates(6));
    expect(columnCount()).toBe(1);
    expect(cardCount()).toBe(6);

    // семь-восемь номеров всё ещё в одной колонке — колонка растёт вниз
    await service.render(plates(8));
    expect(columnCount()).toBe(1);

    await service.render(plates(9));
    expect(columnCount()).toBe(2);
    expect(cardCount()).toBe(9);

    await service.render(plates(17));
    expect(columnCount()).toBe(3);

    const [image] = await service.render(plates(48));
    expect(columnCount()).toBe(6);
    expect(cardCount()).toBe(48);
    expect(longSide(image)).toBeLessThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION);
    const size = pngSize(image);
    expect(size.width + size.height).toBeLessThanOrEqual(10_000);
  });

  it('49 номеров — две картинки', async () => {
    const images = await service.render(plates(49));

    expect(images).toHaveLength(2);
    expect(cardCount()).toBe(1);
  });

  it('длинные имена не выносят картинку за предел Telegram', async () => {
    const longName =
      'Алексей Александрович Константинопольский-Владимировский, старший менеджер отдела';
    const [image] = await service.render(plates(6, longName));

    expect(pngSize(image).height).toBeGreaterThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION - 3);
    expect(longSide(image)).toBeLessThanOrEqual(TELEGRAM_PHOTO_MAX_DIMENSION);
  });

  it('имя владельца экранируется, буква вне шрифта — текстовым фолбэком', async () => {
    await service.render([{ plate: 'О517ХЖ', name: '<b>Витя &Co</b>' }]);
    const html = rendered.at(-1) ?? '';

    expect(html).toContain('&lt;b&gt;Витя &amp;Co&lt;/b&gt;');
    expect(html).not.toContain('<b>');
    // глифы и фолбэк склеиваются без разделителей — запятая массива когда-то попадала в разметку
    expect(html).toContain('</svg><span');
    expect(html).not.toContain('</svg>,');
  });

  it('пустой список — без картинок и без рендера', async () => {
    rendered.length = 0;

    expect(await service.render([])).toEqual([]);
    expect(rendered).toEqual([]);
  });
});

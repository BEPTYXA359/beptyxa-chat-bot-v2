import { describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { HtmlImageRenderer } from './html-image.renderer';

const pixel =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL9WQAAAABJRU5ErkJggg==';

const document = (extra = '') => `<!doctype html>
<html lang="ru">
  <head><meta charset="utf-8"></head>
  <body>
    <main data-image-root style="width: 1200px; background: #1b2838; color: white; padding: 32px; box-sizing: border-box; font-family: Roboto, sans-serif">
      <h1>Цена игры с длинным русским названием, которое должно корректно переноситься</h1>
      <img src="${pixel}" width="10" height="10" alt="">
      <svg viewBox="0 0 24 24" width="24" height="24" aria-label="vector">
        <path d="M0 0 L24 0 L12 24 Z" fill="#66c0f4"></path>
      </svg>
      <div style="container-type: inline-size; width: 500px">
        <span data-cqw style="display: block; font-size: 10cqw">50</span>
      </div>
      ${extra}
    </main>
  </body>
</html>`;

/** Список со строками разной высоты — как DLC-секция карточки */
const listDocument = (rows: number) => `<!doctype html>
<html lang="ru">
  <head><meta charset="utf-8"></head>
  <body>
    <main data-image-root style="width: 1200px; background: #1b2838; color: white; font-family: Roboto, sans-serif">
      <h1 style="margin:0;font-size:40px">Список</h1>
      ${Array.from(
        { length: rows },
        (_, index) =>
          `<div class="row" style="height:${30 + index}px;border-bottom:1px solid #234">Строка ${
            index + 1
          }</div>`,
      ).join('')}
    </main>
  </body>
</html>`;

const pngSize = (png: Buffer) => ({
  width: png.readUInt32BE(16),
  height: png.readUInt32BE(20),
});

/** Рендерер держит браузер в приватном поле — в тестах заглядываем туда, чтобы проверить его жизненный цикл */
const browserOf = (renderer: HtmlImageRenderer): Promise<Browser> => {
  const { browserPromise } = renderer as unknown as {
    browserPromise: Promise<Browser> | undefined;
  };
  if (!browserPromise) throw new Error('браузер не запущен');
  return browserPromise;
};

const hasBrowser = (renderer: HtmlImageRenderer): boolean =>
  Boolean((renderer as unknown as { browserPromise?: unknown }).browserPromise);

const waitFor = async (condition: () => boolean, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expect(condition()).toBe(true);
};

describe('HtmlImageRenderer', () => {
  it('рендерит HTML, кириллицу, SVG и cqw в PNG с динамической высотой', async () => {
    const renderer = new HtmlImageRenderer(0);
    try {
      const shortPng = await renderer.render({ html: document(), width: 1200 });
      const tallPng = await renderer.render({
        html: document('<section style="height: 180px">Дополнительная секция</section>'),
        width: 1200,
      });

      expect(shortPng.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      expect(pngSize(shortPng).width).toBe(1200);
      expect(pngSize(shortPng).height).toBeGreaterThan(0);
      expect(pngSize(tallPng).height).toBeGreaterThan(pngSize(shortPng).height);
    } finally {
      await renderer.close();
    }
  });

  it('deviceScaleFactor удваивает плотность пикселей, не меняя раскладку', async () => {
    const renderer = new HtmlImageRenderer(0);
    try {
      const scale1 = await renderer.render({ html: document(), width: 1200 });
      const scale2 = await renderer.render({
        html: document(),
        width: 1200,
        deviceScaleFactor: 2,
      });
      const size1 = pngSize(scale1);
      const size2 = pngSize(scale2);

      expect(size2.width).toBe(size1.width * 2);
      // дробная высота при масштабировании клипа может отличаться на пиксель
      expect(Math.abs(size2.height - size1.height * 2)).toBeLessThanOrEqual(2);
    } finally {
      await renderer.close();
    }
  });

  it('дробная высота корня не добирается посторонним рядом — скриншот по целым пикселям', async () => {
    const renderer = new HtmlImageRenderer(0);
    try {
      // 100.5 px: element screenshot округлил бы рамку вверх и прихватил бы 101-ю строку
      const png = await renderer.render({
        html:
          '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
          '<main data-image-root style="width:300px;height:100.5px;background:#1b2838"></main></body></html>',
        width: 300,
      });

      expect(pngSize(png).width).toBe(300);
      expect(pngSize(png).height).toBe(100);
    } finally {
      await renderer.close();
    }
  });

  it('layout() отдаёт высоту корня и высоты элементов по отдельности, без скриншота', async () => {
    const renderer = new HtmlImageRenderer(0);
    try {
      const layout = await renderer.layout({
        html: listDocument(3),
        width: 1200,
        itemsSelector: '.row',
      });

      expect(layout.itemHeights).toHaveLength(3);
      // высота строки = свой height + рамка 1px
      expect(layout.itemHeights[0]).toBe(31);
      expect(layout.itemHeights[2]).toBe(33);
      const rowsHeight = layout.itemHeights.reduce((sum, height) => sum + height, 0);
      expect(layout.height).toBeGreaterThan(rowsHeight);

      // замер совпадает с высотой скриншота того же документа
      const png = await renderer.render({ html: listDocument(3), width: 1200 });
      expect(Math.abs(pngSize(png).height - layout.height)).toBeLessThanOrEqual(1);

      // селектор ничего не нашёл — высота корня есть, список пуст
      const withoutItems = await renderer.layout({
        html: listDocument(2),
        width: 1200,
        itemsSelector: '.missing',
      });
      expect(withoutItems.itemHeights).toEqual([]);
      expect(withoutItems.height).toBeGreaterThan(0);
      expect(withoutItems.extraHeights).toEqual([]);

      // extraSelectors: по одному значению на каждый найденный элемент, в порядке селекторов,
      // даже если в документе они идут иначе
      const withExtra = await renderer.layout({
        html: listDocument(3),
        width: 1200,
        itemsSelector: '.row',
        extraSelectors: ['.row', 'h1', '.missing', 'h1'],
      });
      expect(withExtra.extraHeights.slice(0, 3)).toEqual([31, 32, 33]);
      expect(withExtra.extraHeights).toHaveLength(5);
      expect(withExtra.extraHeights[3]).toBe(withExtra.extraHeights[4]);
    } finally {
      await renderer.close();
    }
  });

  it('перезапускает браузер после его закрытия или падения', async () => {
    const renderer = new HtmlImageRenderer(0);
    try {
      await renderer.render({ html: document(), width: 1200 });
      const first = await browserOf(renderer);

      // падение или закрытие извне: рендерер об этом не знает
      await first.close();
      expect(first.isConnected()).toBe(false);

      const png = await renderer.render({ html: document(), width: 1200 });
      expect(pngSize(png).width).toBe(1200);
      expect(await browserOf(renderer)).not.toBe(first);
    } finally {
      await renderer.close();
    }
  });

  it('закрывает браузер после простоя и запускает его снова на следующем рендере', async () => {
    const renderer = new HtmlImageRenderer(100);
    try {
      await renderer.render({ html: document(), width: 1200 });
      expect(hasBrowser(renderer)).toBe(true);

      await waitFor(() => !hasBrowser(renderer));

      const png = await renderer.render({ html: document(), width: 1200 });
      expect(pngSize(png).width).toBe(1200);
      expect(hasBrowser(renderer)).toBe(true);
    } finally {
      await renderer.close();
    }
    expect(hasBrowser(renderer)).toBe(false);
  });

  it('не закрывает браузер в простое, пока идут рендеры', async () => {
    const renderer = new HtmlImageRenderer(200);
    try {
      await renderer.render({ html: document(), width: 1200 });
      // каждый рендер продлевает простой: три рендера с интервалом короче таймаута
      for (let round = 0; round < 3; round++) {
        await new Promise((resolve) => setTimeout(resolve, 120));
        await renderer.render({ html: document(), width: 1200 });
        expect(hasBrowser(renderer)).toBe(true);
      }
    } finally {
      await renderer.close();
    }
  });

  it('close() не бросает, когда браузер уже мёртв', async () => {
    const renderer = new HtmlImageRenderer(0);
    await renderer.render({ html: document(), width: 1200 });
    await (await browserOf(renderer)).close();

    await expect(renderer.close()).resolves.toBeUndefined();
    expect(hasBrowser(renderer)).toBe(false);
  });
});

import { readFile } from 'node:fs/promises';
import { chromium, type Browser, type Page } from 'playwright';
import { SerialQueue } from '../utils/serial-queue.util';
import type {
  HtmlImageLayout,
  HtmlImageLayoutInput,
  HtmlImageRenderInput,
} from './image-renderer.types';

const FONT_FACES = [
  {
    subset: 'cyrillic',
    unicodeRange: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
  },
  {
    subset: 'latin-ext',
    unicodeRange:
      'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
  },
  {
    subset: 'latin',
    unicodeRange:
      'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  },
] as const;

/** Сколько браузер живёт в простое после последнего рендера — потом закрывается, чтобы не держать память */
const IDLE_CLOSE_MS = 60 * 1000;

export class HtmlImageRenderer {
  private browserPromise: Promise<Browser> | undefined;
  private readonly queue = new SerialQueue();
  private idleTimer: NodeJS.Timeout | undefined;
  private readonly fontCssPromise = this.loadFontCss();

  /** idleCloseMs <= 0 — не закрывать браузер в простое */
  public constructor(private readonly idleCloseMs: number = IDLE_CLOSE_MS) {}

  public render(input: HtmlImageRenderInput): Promise<Buffer> {
    return this.enqueue(input, async (page) => {
      const root = page.locator(input.selector ?? '[data-image-root]');
      const box = await root.boundingBox();
      if (!box) throw new Error(`Не найден элемент ${input.selector ?? '[data-image-root]'}`);
      // клип не снимает за пределами вьюпорта — растягиваем его до высоты контента;
      // высота раскладки зависит только от ширины, так что контент не сдвинется
      await page.setViewportSize({
        width: input.width,
        height: Math.max(1, Math.floor(box.height)),
      });
      const resized = (await root.boundingBox()) ?? box;
      // снимаем клипом по целым пикселям: locator.screenshot() округляет дробную рамку
      // вверх, и лишний ряд добирается белым фоном страницы
      return page.screenshot({
        clip: {
          x: resized.x,
          y: resized.y,
          width: Math.floor(resized.width),
          height: Math.floor(resized.height),
        },
        type: 'png',
        animations: 'disabled',
      });
    });
  }

  /** Замер раскладки без скриншота: высота корня, высоты повторяющихся элементов и элементов из extraSelectors */
  public layout(input: HtmlImageLayoutInput): Promise<HtmlImageLayout> {
    return this.enqueue(input, async (page) => {
      const root = await page.locator(input.selector ?? '[data-image-root]').boundingBox();
      const itemHeights = await page.$$eval(input.itemsSelector, (items) =>
        items.map((item) => item.getBoundingClientRect().height),
      );
      // селекторы замеряем по одному: объединённый запятой список вернул бы элементы в порядке документа
      const extraHeights: number[] = [];
      for (const selector of input.extraSelectors ?? []) {
        extraHeights.push(
          ...(await page.$$eval(selector, (elements) =>
            elements.map((element) => element.getBoundingClientRect().height),
          )),
        );
      }
      return { height: root?.height ?? 0, itemHeights, extraHeights };
    });
  }

  public async close(): Promise<void> {
    clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const browserPromise = this.browserPromise;
    this.browserPromise = undefined;
    if (!browserPromise) return;

    // упавший запуск уже доложил о себе вызвавшему рендеру — здесь его молча пропускаем
    const browser = await browserPromise.catch(() => null);
    if (browser) await browser.close();
  }

  /** Все задачи гоняются по очереди: по одному контексту за раз, чтобы не размножать память Chromium */
  private enqueue<TValue>(
    input: HtmlImageRenderInput,
    job: (page: Page) => Promise<TValue>,
  ): Promise<TValue> {
    return this.queue.run(async () => {
      try {
        return await this.withPage(input, job);
      } finally {
        this.scheduleIdleClose();
      }
    });
  }

  private async withPage<TValue>(
    input: HtmlImageRenderInput,
    job: (page: Page) => Promise<TValue>,
  ): Promise<TValue> {
    const browser = await this.getBrowser();
    const context = await browser.newContext({
      viewport: { width: input.width, height: 100 },
      deviceScaleFactor: input.deviceScaleFactor ?? 1,
      offline: true,
    });

    try {
      const page = await context.newPage();
      await page.route(/^https?:\/\//, (route) => route.abort());
      const html = await this.injectAssets(input.html);
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate('document.fonts.ready');
      return await job(page);
    } finally {
      await context.close();
    }
  }

  /** Браузер запускается лениво; после падения или закрытия извне следующий рендер запускает новый */
  private getBrowser(): Promise<Browser> {
    if (!this.browserPromise) {
      const tracked: Promise<Browser> = chromium
        .launch({ headless: true, args: ['--disable-dev-shm-usage'] })
        .then(
          (browser) => {
            browser.on('disconnected', () => this.forgetBrowser(tracked));
            return browser;
          },
          (error: unknown) => {
            this.forgetBrowser(tracked);
            throw error;
          },
        );
      this.browserPromise = tracked;
    }
    return this.browserPromise;
  }

  private forgetBrowser(promise: Promise<Browser>): void {
    if (this.browserPromise === promise) this.browserPromise = undefined;
  }

  private scheduleIdleClose(): void {
    if (this.idleCloseMs <= 0) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      // через ту же очередь, чтобы не закрыть браузер под идущим рендером
      void this.queue.run(() => this.close()).catch(() => undefined);
    }, this.idleCloseMs);
    // таймер не должен держать процесс живым
    this.idleTimer.unref();
  }

  private async injectAssets(html: string): Promise<string> {
    const style = `<style>${await this.fontCssPromise}html,body{margin:0;padding:0;background:transparent;}</style>`;
    if (html.includes('</head>')) return html.replace('</head>', `${style}</head>`);
    return `${style}${html}`;
  }

  private async loadFontCss(): Promise<string> {
    const faces = await Promise.all(
      FONT_FACES.flatMap(({ subset, unicodeRange }) =>
        ([400, 700] as const).map(async (weight) => {
          const path = require.resolve(
            `@fontsource/roboto/files/roboto-${subset}-${weight}-normal.woff`,
          );
          const data = await readFile(path);
          return `@font-face{font-family:'Roboto';font-style:normal;font-display:block;font-weight:${weight};src:url(data:font/woff;base64,${data.toString('base64')}) format('woff');unicode-range:${unicodeRange};}`;
        }),
      ),
    );
    return faces.join('');
  }
}

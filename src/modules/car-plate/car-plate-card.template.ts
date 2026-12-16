import { normalizePlate, toDisplayLatin } from './car-plate.types';
import type { PlateCardData } from './car-plate-card.layout';
import { PLATE_FONT_SCALE, PLATE_GLYPH_BOUNDS, PLATE_GLYPHS } from './plate-glyphs.generated';
import { escapeHtml } from '../../shared/utils/html.util';

/**
 * Ширина карточки в CSS-пикселях. Готовая картинка при масштабе 2 даёт 1200 px на карточку —
 * на телефоне она получается размером с карточку Mini App.
 */
export const CARD_WIDTH = 600;
/** Карточка в Mini App: табличка 343 px и рамка по 7 px — все её размеры заданы в таких пикселях (переменная --u) */
const APP_CARD_WIDTH = 343 + 2 * 7;
const APP_PX = CARD_WIDTH / APP_CARD_WIDTH;
/** Промежуток между карточками в списке Mini App */
const APP_COLUMN_GAP = 10;
/** Поля картинки вокруг колонок — как боковые поля страницы Mini App */
const APP_SHEET_PADDING = 16;

/**
 * Ширина картинки с таким числом колонок — от неё зависит масштаб рендера.
 * Поля и промежутки заданы в пикселях Mini App, поэтому результат дробный; вьюпорт браузера — целый.
 */
export const sheetWidth = (columnCount: number): number =>
  Math.ceil(
    2 * APP_SHEET_PADDING * APP_PX +
      columnCount * CARD_WIDTH +
      (columnCount - 1) * APP_COLUMN_GAP * APP_PX,
  );

const MONO_FONT_FAMILY = `'Roboto Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace`;

const UNITS_PER_EM = 1000;
const FALLBACK_SIZE_RATIO = 0.8;
const FALLBACK_LINE_HEIGHT = PLATE_FONT_SCALE / FALLBACK_SIZE_RATIO;

/** Размер текста таблички в долях её ширины: вместо container query единиц Mini App — то же самое через --pw */
const PLATE_MAIN_SIZE = 'var(--pw) * 25 / 100';
const PLATE_REGION_SIZE = 'var(--pw) * 13 / 100';

interface TextChunk {
  kind: 'glyph' | 'text';
  value: string;
}

/** Символы шрифта RoadNumbers идут рядами контуров, остальные (например, Ж) — обычным текстом */
const chunkText = (text: string): TextChunk[] => {
  const chunks: TextChunk[] = [];
  for (const char of [...text]) {
    const kind = PLATE_GLYPHS[char] ? 'glyph' : 'text';
    const last = chunks[chunks.length - 1];
    if (last && last.kind === kind) {
      last.value += char;
    } else {
      chunks.push({ kind, value: char });
    }
  }
  return chunks;
};

/** Ряд глифов: контуры привязаны к базовой линии и делят общий viewBox, поэтому масштабируются одинаково */
const glyphRunHtml = (value: string, gap: number, size: string): string => {
  const paths: string[] = [];
  let cursor = 0;
  for (const char of [...value]) {
    const glyph = PLATE_GLYPHS[char];
    paths.push(`<path d="${glyph.d}" transform="translate(${cursor} 0)" fill="currentColor"/>`);
    cursor += glyph.advance + gap;
  }
  const totalWidth = cursor - gap;
  const { minY, maxY } = PLATE_GLYPH_BOUNDS;
  const viewBoxHeight = maxY - minY;
  const widthRatio = ((PLATE_FONT_SCALE * totalWidth) / viewBoxHeight).toFixed(4);

  return `<svg viewBox="0 ${minY} ${totalWidth} ${viewBoxHeight}" style="display:block;height:calc(${size} * ${PLATE_FONT_SCALE});width:calc(${size} * ${widthRatio})">${paths.join('')}</svg>`;
};

/** Текст таблички: size — «font-size» в em-смысле, spacingEm — трекинг между глифами в долях size */
const glyphTextHtml = (text: string, size: string, spacingEm = 0): string => {
  const chunks = chunkText(text);
  if (chunks.length === 0) return '';

  const gap = spacingEm * UNITS_PER_EM;
  if (chunks.length === 1 && chunks[0].kind === 'glyph') {
    return glyphRunHtml(chunks[0].value, gap, size);
  }

  const columnGap = spacingEm ? `column-gap:calc(${size} * ${spacingEm});` : '';
  const parts = chunks.map((chunk) =>
    chunk.kind === 'glyph'
      ? glyphRunHtml(chunk.value, gap, size)
      : `<span style="font-family:${MONO_FONT_FAMILY};font-size:calc(${size} * ${FALLBACK_SIZE_RATIO});line-height:${FALLBACK_LINE_HEIGHT};font-weight:400;white-space:pre">${escapeHtml(chunk.value)}</span>`,
  );
  return `<div style="display:flex;align-items:center;${columnGap}">${parts.join('')}</div>`;
};

/** Белая табличка: основная часть номера и колонка региона с делителем, RUS и флагом */
const plateHtml = (plate: string): string => {
  const display = toDisplayLatin(normalizePlate(plate));
  const match = /(.+?)(\d{2,3})$/.exec(display);
  const main = match ? match[1] : display;
  const region = match ? match[2] : '';

  return `<div class="plate">
    <div class="plate-inner">
      <div class="plate-main">${glyphTextHtml(main, PLATE_MAIN_SIZE, 0.06)}</div>
      <div class="plate-region">
        <div class="plate-region-number">${glyphTextHtml(region, PLATE_REGION_SIZE)}</div>
        <div class="plate-region-foot">
          <span class="plate-region-rus">RUS</span>
          <span class="plate-flag"><span class="plate-flag-white"></span><span class="plate-flag-blue"></span><span class="plate-flag-red"></span></span>
        </div>
      </div>
    </div>
  </div>`;
};

const cardHtml = ({ plate, name }: PlateCardData): string =>
  `<div class="card">
    ${plateHtml(plate)}
    <div class="card-name"><span>${escapeHtml(name)}</span></div>
  </div>`;

const sheetStyles = (): string => `
    * { box-sizing: border-box; }
    .sheet {
      /* один пиксель Mini App и ширина таблички — все размеры карточки выражены через них */
      --u: calc(${CARD_WIDTH}px / ${APP_CARD_WIDTH});
      --pw: calc(${CARD_WIDTH}px - var(--u) * 14);
      --plate-ink: #0a0a0a;
      display: flex;
      align-items: flex-start;
      gap: calc(var(--u) * ${APP_COLUMN_GAP});
      padding: calc(var(--u) * ${APP_SHEET_PADDING});
      background: #f2f3f5;
    }
    .col { width: ${CARD_WIDTH}px; flex: none; display: flex; flex-direction: column; gap: calc(var(--u) * ${APP_COLUMN_GAP}); }
    .card {
      width: 100%;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      background: #18181b;
      border-radius: calc(var(--u) * 12);
      padding: calc(var(--u) * 7) calc(var(--u) * 7) 0;
      box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.08);
      font-family: 'Roboto', Arial, sans-serif;
    }
    .card-name { padding: calc(var(--u) * 8) calc(var(--u) * 10) calc(var(--u) * 9); text-align: center; }
    .card-name span {
      color: #fff;
      font-size: calc(var(--u) * 13);
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      word-break: break-word;
      line-height: 1.3;
    }
    .plate { width: 100%; aspect-ratio: 520 / 110; background: #fff; border-radius: calc(var(--pw) * 1.6 / 100); color: var(--plate-ink); }
    .plate-inner { height: 100%; display: flex; align-items: stretch; overflow: hidden; }
    .plate-main { flex: 1; display: flex; align-items: center; justify-content: center; padding: 0 calc(var(--pw) * 2 / 100); overflow: hidden; }
    .plate-region {
      flex: 0 0 calc(var(--pw) * 22 / 100);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-around;
      border-left: calc(var(--pw) * 1.2 / 100) solid var(--plate-ink);
      padding: calc(var(--pw) * 1.8 / 100) calc(var(--pw) * 0.5 / 100) calc(var(--pw) * 1.4 / 100);
    }
    .plate-region-number { min-height: calc(var(--pw) * 8.5 / 100); display: flex; align-items: center; }
    .plate-region-foot { display: flex; align-items: center; column-gap: calc(var(--pw) * 1 / 100); line-height: 1; }
    .plate-region-rus {
      font-family: ${MONO_FONT_FAMILY};
      font-size: calc(var(--pw) * 3.8 / 100);
      font-weight: 400;
      letter-spacing: 0.2em;
      color: var(--plate-ink);
    }
    .plate-flag { display: flex; flex-direction: column; width: calc(var(--pw) * 6.5 / 100); }
    .plate-flag span { height: calc(var(--pw) * 1.3 / 100); }
    .plate-flag-white { background: #fff; border: calc(var(--pw) * 0.3 / 100) solid rgba(0, 0, 0, 0.45); border-radius: calc(var(--pw) * 0.2 / 100); }
    .plate-flag-blue { background: rgb(12, 117, 197); }
    .plate-flag-red { background: #d52b1e; }
  `;

/** Картинка с колонками карточек номеров */
export const buildSheetHtml = (columns: PlateCardData[][]): string => `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <style>${sheetStyles()}</style>
</head>
<body>
  <div class="sheet" data-image-root>
${columns
  .map(
    (column) => `    <div class="col">
${column.map((plate) => `      ${cardHtml(plate)}`).join('\n')}
    </div>`,
  )
  .join('\n')}
  </div>
</body>
</html>`;

export interface HtmlImageRenderInput {
  html: string;
  width: number;
  deviceScaleFactor?: number;
  selector?: string;
}

export interface HtmlImageLayoutInput extends HtmlImageRenderInput {
  /** Повторяющиеся элементы, высоты которых нужны по отдельности (например, строки списка) */
  itemsSelector: string;
}

/** Результат замера раскладки без скриншота */
export interface HtmlImageLayout {
  height: number;
  itemHeights: number[];
}

export interface ImageAsset {
  data: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

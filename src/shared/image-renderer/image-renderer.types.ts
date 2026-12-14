export interface HtmlImageRenderInput {
  html: string;
  width: number;
  deviceScaleFactor?: number;
  selector?: string;
}

export interface HtmlImageLayoutInput extends HtmlImageRenderInput {
  /** Повторяющиеся элементы, высоты которых нужны по отдельности (например, строки списка) */
  itemsSelector: string;
  /** Элементы, чья высота нужна помимо корня */
  extraSelectors?: string[];
}

/** Результат замера раскладки без скриншота */
export interface HtmlImageLayout {
  height: number;
  itemHeights: number[];
  /** Высоты элементов из extraSelectors: подряд все элементы первого селектора, затем второго и т.д. */
  extraHeights: number[];
}

export interface ImageAsset {
  data: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

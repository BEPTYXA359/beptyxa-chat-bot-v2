/** Telegram хранит фото не крупнее 2560 px по длинной стороне — что длиннее, ужмёт */
export const TELEGRAM_PHOTO_MAX_DIMENSION = 2560;

/**
 * Масштаб, при котором сторона length CSS-пикселей в готовом PNG — ровно предел Telegram;
 * выше 2x не увеличивается — резкость дальше не видна, а файл растёт
 */
export const renderScaleFor = (length: number): number =>
  Math.min(2, (TELEGRAM_PHOTO_MAX_DIMENSION - 1) / Math.max(1, length));

/**
 * Масштаб для Steam-карточки: длинная сторона PNG — ровно предел Telegram; у невысокой
 * карточки длинная сторона — ширина. Картинку выше предела Telegram ужмёт и так — её считаем в 1x.
 */
export const renderScale = (height: number, width: number): number => {
  const longSide = Math.max(width, Math.floor(height));
  if (longSide > TELEGRAM_PHOTO_MAX_DIMENSION) return 1;
  return renderScaleFor(longSide);
};

/** Высота PNG из заголовка файла: IHDR начинается с 8 байта сигнатуры, размеры — с 16-го */
export const pngHeight = (png: Buffer): number => png.readUInt32BE(20);

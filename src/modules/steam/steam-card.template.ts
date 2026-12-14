import type { SteamService } from './steam.service';
import type { SteamCardHtmlInput } from './steam-card.service';
import type { SteamHeroImage } from './steam-hero.service';
import { isLayeredHeroImage } from './steam-hero.service';
import type { ImageAsset } from '../../shared/image-renderer/image-renderer.types';
import type { ConvertedEdition } from './steam.types';
import { pluralRu } from '../../shared/utils/text.util';

/**
 * Ширина карточки в CSS-пикселях — зависит от раскладки. Готовая картинка умещается по ширине
 * экрана телефона, поэтому чем шире карточка, тем мельче в ней текст: ширина — плата за то,
 * чтобы названия DLC ложились в одну строку с ценой.
 *
 * Без DLC (одна колонка) узких мест нет — карточка узкая, текст крупный.
 * С DLC (две колонки) колонка списка шире: при 2000 название и цена ложатся в одну строку
 * у 98% позиций без скидки и у 85% на распродаже (242 позиции из семи игр), при 1500 — 79% и 56%.
 * Telegram хранит фото до 2560 px по длинной стороне — это предел и для ширины.
 */
export const CARD_WIDTH_SINGLE = 1200;
export const CARD_WIDTH_SPLIT = 2000;

export const cardWidth = (hasDlc: boolean): number =>
  hasDlc ? CARD_WIDTH_SPLIT : CARD_WIDTH_SINGLE;

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const assetDataUrl = (asset: ImageAsset): string =>
  `data:${asset.mimeType};base64,${asset.data.toString('base64')}`;

/** Обложка: фон с логотипом из библиотеки Steam, одиночная картинка или плейсхолдер */
const heroHtml = (hero: SteamHeroImage | undefined): string => {
  if (!hero) return '<div class="hero hero-placeholder"><span>STEAM</span></div>';
  if (isLayeredHeroImage(hero)) {
    return `<div class="hero"><img src="${assetDataUrl(hero.background)}" alt=""><img class="hero-logo" src="${assetDataUrl(hero.logo)}" alt=""></div>`;
  }
  return `<div class="hero"><img src="${assetDataUrl(hero)}" alt=""></div>`;
};

const priceHtml = (item: ConvertedEdition, steam: SteamService, subscription = false): string => {
  if (item.isFree) return '<span class="free">Бесплатно</span>';

  const period = subscription ? ` / ${escapeHtml(steam.formatSubscriptionPeriod(item.name))}` : '';
  const parts: string[] = [];
  if (item.discountPercent !== null && item.discountPercent > 0) {
    parts.push(`<span class="discount">−${item.discountPercent}%</span>`);
  }
  if (item.originalPrice !== null && item.originalPrice > item.finalPrice) {
    parts.push(
      `<span class="original">${escapeHtml(steam.formatMoney(item.originalPrice, item.currency))}</span>`,
    );
  }
  parts.push(
    `<span class="final">${escapeHtml(steam.formatMoney(item.finalPrice, item.currency))}${period}</span>`,
  );
  if (
    item.convertedPrice !== null &&
    item.currency.toUpperCase() !== item.targetCurrency.toUpperCase()
  ) {
    parts.push(
      `<span class="converted">~${escapeHtml(steam.formatMoney(item.convertedPrice, item.targetCurrency))}${period}</span>`,
    );
  }
  return parts.join('');
};

/** Строка списка: название и цены; ложатся ли они в одну линию, решает раскладка */
const rowHtml = (item: ConvertedEdition, steam: SteamService, subscription = false): string =>
  `<div class="price-row">
        <div class="edition-name">${escapeHtml(item.name)}</div>
        <div class="prices">${priceHtml(item, steam, subscription)}</div>
      </div>`;

interface SectionOptions {
  subscription?: boolean;
  footerHtml?: string;
  className?: string;
}

const sectionHtml = (
  title: string,
  items: ConvertedEdition[],
  steam: SteamService,
  { subscription = false, footerHtml = '', className = '' }: SectionOptions = {},
): string => {
  if (items.length === 0) return '';
  const rows = items.map((item) => rowHtml(item, steam, subscription)).join('');
  return `<section class="price-section${className ? ` ${className}` : ''}">
    <h2>${title}</h2>
    <div class="column-labels"><span>Название</span><span>Цена</span></div>
    <div class="rows">${rows}</div>
    ${footerHtml ? `<div class="panel-footer">${footerHtml}</div>` : ''}
  </section>`;
};

/** Итоговая строка суммы DLC — как в табличном варианте, только платные позиции */
const totalRowHtml = (dlcs: ConvertedEdition[], steam: SteamService): string => {
  if (dlcs.length < 2) return '';

  let totalOriginal = 0;
  let totalConverted = 0;
  for (const dlc of dlcs) {
    if (dlc.isFree) continue;
    totalOriginal += dlc.finalPrice;
    if (dlc.convertedPrice !== null) totalConverted += dlc.convertedPrice;
  }

  const hasConversion = dlcs[0].currency.toUpperCase() !== dlcs[0].targetCurrency.toUpperCase();
  const converted = hasConversion
    ? `<span class="converted">~${escapeHtml(steam.formatMoney(totalConverted, dlcs[0].targetCurrency))}</span>`
    : '';
  return `<div class="total-row"><span>Итого (${dlcs.length} шт.)</span><div class="prices"><span class="final">${escapeHtml(steam.formatMoney(totalOriginal, dlcs[0].currency))}</span>${converted}</div></div>`;
};

const cardStyles = (width: number): string => `
    * { box-sizing: border-box; }
    body { width: ${width}px; }
    .card {
      /* содержимое одной колонки, когда карточка в две колонки: (ширина − поля 2×32 − промежуток 28) / 2 − поля панели 2×24 */
      --col-inner: calc((${width}px - 64px - 28px) / 2 - 48px);
      width: ${width}px;
      padding: 32px;
      background: linear-gradient(145deg, #2a475e 0%, #1b2838 38%, #101822 100%);
      color: #c7d5e0;
      font-family: 'Roboto', Arial, sans-serif;
      font-size: 25px;
      line-height: 1.35;
    }
    .hero {
      position: relative;
      width: 100%;
      aspect-ratio: 460 / 215;
      overflow: hidden;
      border-radius: 8px;
      background: #101822;
    }
    .hero > img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .hero > .hero-logo {
      right: auto;
      bottom: auto;
      left: 50%;
      top: 50%;
      width: auto;
      height: auto;
      max-width: 600px;
      max-height: 58%;
      transform: translate(-50%, -50%);
      object-fit: contain;
    }
    .hero-placeholder { display: flex; align-items: center; justify-content: center; color: #66c0f4; }
    .hero-placeholder span { font-size: 68px; font-weight: 700; letter-spacing: .14em; }
    .heading { padding: 28px 2px 4px; }
    .badges { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 14px; }
    .badge {
      padding: 5px 12px;
      border-radius: 4px;
      background: rgba(102,192,244,.12);
      color: #66c0f4;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: .1em;
    }
    .badge.language { color: #c7d5e0; letter-spacing: 0; font-weight: 400; }
    h1 { margin: 0; color: #fff; font-size: 46px; line-height: 1.16; font-weight: 700; overflow-wrap: anywhere; }
    .release { margin-top: 14px; color: #8f98a0; font-size: 23px; }
    .price-section {
      margin-top: 24px;
      padding: 24px;
      border: 1px solid rgba(255,255,255,.06);
      border-radius: 8px;
      background: rgba(7,14,22,.56);
    }
    h2 { margin: 0 0 16px; color: #fff; font-size: 28px; font-weight: 400; }
    .column-labels {
      display: flex;
      justify-content: space-between;
      padding: 0 0 10px;
      border-bottom: 1px solid rgba(199,213,224,.16);
      color: #8f98a0;
      font-size: 18px;
      text-transform: uppercase;
      letter-spacing: .07em;
    }
    .price-row {
      display: flex;
      gap: 28px;
      align-items: center;
      padding: 18px 0;
      border-bottom: 1px solid rgba(199,213,224,.08);
    }
    .price-row:last-child { border-bottom: 0; padding-bottom: 0; }
    .edition-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .prices { display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end; align-items: center; text-align: right; }
    .discount { padding: 4px 9px; border-radius: 4px; background: #4c6b22; color: #a4d007; font-weight: 700; }
    .original { color: #8f98a0; text-decoration: line-through; }
    .final { color: #fff; font-weight: 700; white-space: nowrap; }
    .converted { color: #66c0f4; white-space: nowrap; }
    .free { color: #a4d007; font-weight: 700; }
    .total-row {
      display: flex;
      gap: 28px;
      align-items: center;
      justify-content: space-between;
      padding-top: 14px;
      color: #fff;
      font-weight: 700;
    }
    .stopped { margin-top: 26px; padding: 24px; border-radius: 8px; background: rgba(7,14,22,.56); color: #8f98a0; text-align: center; }
    .stopped.truncated { margin-top: 12px; padding: 12px 24px; font-size: 20px; }

    /* Узкая раскладка (обе колонки и продолжение списка): название и цены в одну строку,
       пока помещаются; иначе цены со значком скидки уходят под название. Название длиннее
       двух строк обрезается, чтобы одна позиция не съедала колонку */
    .narrow .price-row { flex-wrap: wrap; gap: 2px 16px; padding: 10px 0; line-height: 1.2; }
    .narrow .edition-name {
      flex: 1 1 auto;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .narrow .prices { margin-left: auto; }
    .narrow .discount { flex: none; padding: 2px 8px; font-size: 22px; }

    /* Две колонки: слева игра, справа DLC. Обе дотягиваются до высоты той, что длиннее */
    .split { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; align-items: stretch; }
    .col-main { display: flex; flex-direction: column; min-width: 0; }
    .col-main > :last-child { flex: 1 0 auto; }
    .split > .price-section { margin-top: 0; display: flex; flex-direction: column; }
    .split > .price-section .rows { flex: 1 0 auto; }
    .split .hero-logo { max-width: 88%; }
    .split h1 { font-size: 40px; }
    /* итог и примечание о скрытых: блок не пропускает через себя отступ примечания — высота блока и есть высота «подвала» панели */
    .panel-footer { display: flow-root; }
    /* продолжение списка на всю ширину: колонки той же ширины, что и колонки сверху */
    .band-grid { display: grid; grid-template-columns: repeat(2, var(--col-inner)); justify-content: space-between; align-items: start; }
    /* раскладка для замера: колонки не дотягиваются друг до друга — видна естественная высота каждой */
    .measure .split { align-items: start; }
    .measure .col-main > :last-child { flex: 0 0 auto; }
  `;

const pageShell = (bodyHtml: string, width: number, extraClass = ''): string => `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <style>${cardStyles(width)}</style>
</head>
<body>
  <main class="card${extraClass ? ` ${extraClass}` : ''}" data-image-root>
${bodyHtml}
  </main>
</body>
</html>`;

const truncatedNoteHtml = (hiddenCount: number): string => {
  if (hiddenCount <= 0) return '';
  return `<div class="stopped truncated">…и ещё ${hiddenCount} ${pluralRu(hiddenCount, 'позиция', 'позиции', 'позиций')}</div>`;
};

/** Продолжение DLC-списка на всю ширину карточки, под обеими колонками */
const dlcBandHtml = (
  band: { left: ConvertedEdition[]; right: ConvertedEdition[] },
  footerHtml: string,
  steam: SteamService,
): string =>
  `<section class="price-section dlc-section dlc-band narrow">
    <h2>DLC — продолжение</h2>
    <div class="band-grid">
      <div class="band-col">${band.left.map((item) => rowHtml(item, steam)).join('')}</div>
      <div class="band-col">${band.right.map((item) => rowHtml(item, steam)).join('')}</div>
    </div>
    ${footerHtml}
  </section>`;

export const buildSteamCardHtml = (input: SteamCardHtmlInput, steam: SteamService): string => {
  const { info, editions, subscriptions, bundles, hero, dlcMain, dlcBand, dlcHiddenCount } = input;
  const badges = [
    '<span class="badge">STEAM</span>',
    info.hasRussianText ? '<span class="badge language">Русский текст</span>' : '',
    info.hasRussianVoice ? '<span class="badge language">Русская озвучка</span>' : '',
  ].join('');
  const heading = `<header class="heading">
      <div class="badges">${badges}</div>
      <h1>${escapeHtml(info.gameName)}</h1>
      ${
        info.isComingSoon
          ? `<div class="release">${escapeHtml(info.releaseDate ? steam.formatReleaseDate(info.releaseDate) : 'В разработке')}</div>`
          : ''
      }
    </header>`;
  const stopped =
    editions.length === 0 && subscriptions.length === 0 && !info.isComingSoon && !info.isGameFree
      ? '<div class="stopped">Продажи прекращены</div>'
      : '';

  const width = cardWidth(Boolean(dlcMain?.length));

  // DLC на карточке нет — одна колонка на всю ширину
  if (!dlcMain || dlcMain.length === 0) {
    return pageShell(
      `
    ${heroHtml(hero)}
    ${heading}
    ${sectionHtml('Издания', editions, steam)}
    ${sectionHtml('Подписка', subscriptions, steam, { subscription: true })}
    ${sectionHtml('Бандлы', bundles, steam)}
    ${stopped}`,
      width,
      input.measure ? 'measure' : '',
    );
  }

  const band = dlcBand ?? { left: [], right: [] };
  const hasBand = band.left.length + band.right.length > 0;
  // итог и примечание о скрытых — в последней панели со списком
  const footerHtml =
    totalRowHtml([...dlcMain, ...band.left, ...band.right], steam) +
    truncatedNoteHtml(dlcHiddenCount);

  return pageShell(
    `
    <div class="split narrow">
      <div class="col-main">
        ${heroHtml(hero)}
        ${heading}
        ${sectionHtml('Издания', editions, steam)}
        ${sectionHtml('Подписка', subscriptions, steam, { subscription: true })}
        ${sectionHtml('Бандлы', bundles, steam)}
        ${stopped}
      </div>
      ${sectionHtml('DLC', dlcMain, steam, {
        footerHtml: hasBand ? '' : footerHtml,
        className: 'dlc-section dlc-main',
      })}
    </div>
    ${hasBand ? dlcBandHtml(band, footerHtml, steam) : ''}`,
    width,
    input.measure ? 'measure' : '',
  );
};

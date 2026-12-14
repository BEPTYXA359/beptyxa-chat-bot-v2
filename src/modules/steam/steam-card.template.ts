import type { SteamService } from './steam.service';
import type { SteamCardHtmlInput } from './steam-card.service';
import type { SteamHeroImage } from './steam-hero.service';
import { isLayeredHeroImage } from './steam-hero.service';
import type { ImageAsset } from '../../shared/image-renderer/image-renderer.types';
import type { ConvertedEdition } from './steam.types';
import { pluralRu } from '../../shared/utils/text.util';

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

const sectionHtml = (
  title: string,
  items: ConvertedEdition[],
  steam: SteamService,
  subscription = false,
  footerHtml = '',
  className = '',
): string => {
  if (items.length === 0) return '';
  const rows = items
    .map(
      (item) => `<div class="price-row">
        <div class="edition-name">${escapeHtml(item.name)}</div>
        <div class="prices">${priceHtml(item, steam, subscription)}</div>
      </div>`,
    )
    .join('');
  return `<section class="price-section${className ? ` ${className}` : ''}">
    <h2>${title}</h2>
    <div class="column-labels"><span>Название</span><span>Цена</span></div>
    ${rows}
    ${footerHtml}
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

const cardStyles = `
    * { box-sizing: border-box; }
    body { width: 1200px; }
    .card {
      width: 1200px;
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
    .badges { display: flex; gap: 12px; align-items: center; margin-bottom: 14px; }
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
    footer { padding: 22px 4px 0; color: #8f98a0; font-size: 19px; font-style: italic; }
  `;

const pageShell = (bodyHtml: string): string => `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <style>${cardStyles}</style>
</head>
<body>
  <main class="card" data-image-root>
${bodyHtml}
  </main>
</body>
</html>`;

const truncatedNoteHtml = (hiddenCount: number): string => {
  if (hiddenCount <= 0) return '';
  return `<div class="stopped truncated">…и ещё ${hiddenCount} ${pluralRu(hiddenCount, 'позиция', 'позиции', 'позиций')}</div>`;
};

export const buildSteamCardHtml = (input: SteamCardHtmlInput, steam: SteamService): string => {
  const { info, editions, subscriptions, bundles, options, hero, dlc, dlcHiddenCount } = input;
  const badges = [
    '<span class="badge">STEAM</span>',
    info.hasRussianText ? '<span class="badge language">Русский текст</span>' : '',
    info.hasRussianVoice ? '<span class="badge language">Русская озвучка</span>' : '',
  ].join('');
  const release = info.isComingSoon
    ? `<div class="release">${escapeHtml(info.releaseDate ? steam.formatReleaseDate(info.releaseDate) : 'В разработке')}</div>`
    : '';
  const stopped =
    editions.length === 0 && subscriptions.length === 0 && !info.isComingSoon && !info.isGameFree
      ? '<div class="stopped">Продажи прекращены</div>'
      : '';
  const conversion =
    info.currency.toUpperCase() === options.targetCurrency.toUpperCase()
      ? ''
      : `<footer>${escapeHtml(steam.conversionDescription(options))}</footer>`;

  return pageShell(`
    ${heroHtml(hero)}
    <header class="heading">
      <div class="badges">${badges}</div>
      <h1>${escapeHtml(info.gameName)}</h1>
      ${release}
    </header>
    ${sectionHtml('Издания', editions, steam)}
    ${sectionHtml('Подписка', subscriptions, steam, true)}
    ${sectionHtml('Бандлы', bundles, steam)}
    ${
      dlc && dlc.length > 0
        ? sectionHtml(
            'DLC',
            dlc,
            steam,
            false,
            totalRowHtml(dlc, steam) + truncatedNoteHtml(dlcHiddenCount),
            'dlc-section',
          )
        : ''
    }
    ${stopped}
    ${conversion}
  `);
};

import { escapeHtml } from '../../shared/utils/html.util';
import { fuelBrand } from './fuel-brand';
import {
  buildFuelSummary,
  changeTitle,
  describeChange,
  formatDelta,
  formatDeltaDate,
  formatFuelDate,
  formatPrice,
  hasStaleFuelCells,
} from './fuel.formatter';
import type { FuelChange, FuelNetworkPrices, FuelPrices } from './fuel.types';

export const FUEL_CARD_WIDTH = 1200;

const styles = `
  * { box-sizing: border-box; }
  body { margin: 0; width: ${FUEL_CARD_WIDTH}px; }
  .fuel-sheet {
    width: ${FUEL_CARD_WIDTH}px;
    font-family: 'Roboto', Arial, sans-serif;
    font-variant-numeric: tabular-nums;
  }
  h1 { margin: 0; }

  .fuel-prices { padding: 42px 44px; background: #f5f3ee; color: #191919; }
  .fuel-header { display: flex; align-items: center; justify-content: space-between; gap: 28px; padding-bottom: 25px; border-bottom: 4px solid #191919; }
  .fuel-eyebrow { font-size: 15px; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; }
  .fuel-updated { padding-top: 4px; font-size: 18px; font-weight: 700; text-align: right; white-space: nowrap; }
  .fuel-board { display: grid; grid-template-columns: 205px minmax(0, 1fr); gap: 22px; padding: 24px 0 22px; border-bottom: 1px solid #aaa69d; }
  .fuel-brand-panel { min-width: 0; padding: 16px; background: var(--brand-panel); color: var(--brand-panel-foreground); }
  .fuel-price-brand { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: 1fr auto 1fr; gap: 0; }
  .fuel-price-brand .fuel-brand-name { grid-row: 2; align-self: center; display: block; width: 100%; text-align: center; text-transform: uppercase; text-box: trim-both cap alphabetic; }
  .fuel-price-brand .fuel-brand-meta { grid-row: 3; align-self: end; justify-self: end; margin: 10px -10px -10px 0; font-size: 11px; line-height: 1.2; color: #000; text-align: right; }
  .fuel-brand-name { font-size: 29px; font-weight: 700; line-height: 1; letter-spacing: -.025em; overflow-wrap: anywhere; }
  .fuel-brand-tat { color: #ed3e47; }
  .fuel-brand-neft { color: #009b76; }
  .fuel-board-body { display: grid; grid-template-columns: repeat(var(--fuel-count), minmax(0, 1fr)); align-content: center; gap: 12px; }
  .fuel-price-cell { min-width: 0; }
  .fuel-fuel-label { display: block; min-height: 31px; color: #5f5b54; font-size: 14px; line-height: 1.1; overflow-wrap: anywhere; }
  .fuel-price { display: flex; align-items: baseline; gap: 4px; margin-top: 7px; white-space: nowrap; }
  .fuel-price-value { font-size: 29px; font-weight: 500; line-height: 1; letter-spacing: -.04em; }
  .fuel-price-unit { color: #6c685f; font-size: 12px; }
  .fuel-price-delta { display: block; min-height: 18px; margin-top: 5px; font-size: 13px; font-weight: 700; line-height: 1.15; white-space: nowrap; }
  .fuel-delta-up { color: #b4232f; }
  .fuel-delta-down { color: #087354; }
  .fuel-delta-neutral { color: #5f5b54; }
  .fuel-footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px 20px; margin-top: 22px; color: #6c685f; font-size: 13px; line-height: 1.45; letter-spacing: .05em; }
  .fuel-footer-warning { flex-basis: 100%; margin-top: 10px; color: #7a4300; letter-spacing: normal; }

  .fuel-changes { --tone: #ffb44c; --tone-soft: rgba(255,180,76,.14); padding: 32px; background: #0d1117; background-image: radial-gradient(circle at 50% -20%, #303943 0, #171d24 42%, #0d1117 100%); color: #f5f7fa; }
  .fuel-changes[data-change-tone="up"] { --tone: #ff525d; --tone-soft: rgba(255,82,93,.15); }
  .fuel-changes[data-change-tone="down"] { --tone: #54d47c; --tone-soft: rgba(84,212,124,.14); }
  .fuel-alert-stripe { height: 18px; margin: -32px -32px 28px; background: repeating-linear-gradient(135deg, var(--tone) 0 28px, #171b20 28px 56px); }
  .fuel-change-heading { display: flex; align-items: center; gap: 24px; margin-bottom: 28px; }
  .fuel-change-arrow { flex: none; display: flex; align-items: center; justify-content: center; width: 100px; height: 100px; border: 2px solid var(--tone); border-radius: 18px; background: var(--tone-soft); color: var(--tone); }
  .fuel-arrow-icon { position: relative; display: block; width: 56px; height: 60px; }
  .fuel-arrow-up, .fuel-arrow-down { background: linear-gradient(var(--tone), var(--tone)) center bottom / 8px calc(100% - 10px) no-repeat; }
  .fuel-arrow-up::before, .fuel-arrow-down::before { content: ''; position: absolute; top: 0; left: 50%; transform: translateX(-50%); border-left: 20px solid transparent; border-right: 20px solid transparent; border-bottom: 20px solid var(--tone); }
  .fuel-arrow-down { transform: rotate(180deg); }
  .fuel-arrow-mixed { background: linear-gradient(var(--tone), var(--tone)) center / 8px 32px no-repeat; }
  .fuel-arrow-mixed::before, .fuel-arrow-mixed::after { content: ''; position: absolute; left: 50%; transform: translateX(-50%); border-left: 18px solid transparent; border-right: 18px solid transparent; }
  .fuel-arrow-mixed::before { top: 0; border-bottom: 18px solid var(--tone); }
  .fuel-arrow-mixed::after { bottom: 0; border-top: 18px solid var(--tone); }
  .fuel-change-heading h1 { color: var(--tone); font-size: 49px; line-height: 1.12; letter-spacing: -.02em; }
  .fuel-change-time { margin-top: 10px; color: #9ca8b4; font-size: 21px; }
  .fuel-change-network { display: grid; grid-template-columns: 205px minmax(0, 1fr); gap: 22px; padding: 24px 0 22px; border-bottom: 1px solid #36404a; }
  .fuel-change-network-header { display: grid; grid-template-rows: 1fr auto 1fr; }
  .fuel-change-brand-name { grid-row: 2; align-self: center; text-align: center; text-transform: uppercase; text-box: trim-both cap alphabetic; }
  .fuel-change-list { display: grid; align-content: center; }
  .fuel-change-row { display: grid; grid-template-columns: minmax(110px, 1fr) auto 90px; align-items: center; gap: 18px; min-height: 76px; padding: 12px 0; border-bottom: 1px solid #2a333d; }
  .fuel-change-row:last-child { border-bottom: 0; }
  .fuel-change-label { color: #d5dce3; font-size: 18px; line-height: 1.2; overflow-wrap: anywhere; }
  .fuel-change-values { display: flex; align-items: baseline; gap: 10px; white-space: nowrap; }
  .fuel-change-before { color: #8995a1; font-size: 21px; text-decoration: line-through; }
  .fuel-change-empty { color: #8995a1; font-size: 21px; }
  .fuel-change-arrow-small { color: #697682; font-size: 18px; }
  .fuel-change-after { color: #fff; font-size: 29px; font-weight: 700; letter-spacing: -.04em; }
  .fuel-change-unit { color: #aeb8c2; font-size: 12px; }
  .fuel-change-delta { font-size: 14px; font-weight: 700; text-align: right; white-space: nowrap; }
  .fuel-change-delta-up { color: #ff7b82; }
  .fuel-change-delta-down { color: #73df96; }
  .fuel-change-delta-neutral { color: #c0cad4; }
`;

const page = (body: string): string => `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><style>${styles}</style></head>
<body>${body}</body>
</html>`;

const brandName = (network: string, name: string): string => {
  if (network === 'tatneft') {
    return '<span class="fuel-brand-tat">Тат</span><span class="fuel-brand-neft">нефть</span>';
  }
  return escapeHtml(name);
};

const brandPanel = (
  network: string,
  name: string,
  className: string,
  meta: string,
  nameClass = '',
): string => {
  const brand = fuelBrand(network);
  const panel = network === 'tatneft' ? '#f0f0f0' : brand.header;
  const foreground = network === 'tatneft' ? '#191919' : brand.foreground;
  return `<header class="fuel-brand-panel ${className}" data-brand-panel="${escapeHtml(network)}" style="--brand-panel:${panel};--brand-panel-foreground:${foreground}"><span class="fuel-brand-name${nameClass}" data-brand-name="${escapeHtml(network)}">${brandName(network, name)}</span>${meta}</header>`;
};

const priceDelta = (delta: number | null): string => {
  if (delta === null) return '';
  const className =
    delta > 0 ? 'fuel-delta-up' : delta < 0 ? 'fuel-delta-down' : 'fuel-delta-neutral';
  const prefix = delta > 0 ? '▲ ' : delta < 0 ? '▼ ' : '';
  return `<span class="fuel-price-delta ${className}">${prefix}${formatDelta(delta)}</span>`;
};

export const buildFuelPricesCardHtml = (prices: FuelPrices): string => {
  const summary = buildFuelSummary(prices);
  const boards = summary.columns.map((column, columnIndex) => {
    const network = prices.networks.find((item) => item.network === column.key);
    const rows = summary.rows.map((row) => {
      const cell = row.cells[columnIndex];
      const fuel = network?.fuels.find(
        (item) => item.fuelKey === row.key || item.fuelKey.startsWith(`${row.key}_`),
      );
      const label = fuel?.label ?? row.label;
      return `<div class="fuel-price-cell" data-price-cell="${escapeHtml(row.key)}">
        <span class="fuel-fuel-label">${escapeHtml(label)}</span>
        <div class="fuel-price">
          <span class="fuel-price-value">${cell ? `${formatPrice(cell.price)}${cell.stale ? '*' : ''}` : '—'}</span>
          <span class="fuel-price-unit">₽/л</span>
        </div>
        ${cell ? priceDelta(cell.delta) : ''}
      </div>`;
    });
    const changedAt = prices.changeDates[column.key];
    const changed = changedAt ? formatDeltaDate(changedAt) : '—';
    return `<section class="fuel-board" data-price-board="${escapeHtml(column.key)}" style="--fuel-count:${summary.rows.length}">
      ${brandPanel(column.key, column.title, 'fuel-price-brand', `<span class="fuel-brand-meta">Изменение ${changed}</span>`)}
      <div class="fuel-board-body">${rows.join('')}</div>
    </section>`;
  });
  const footerNotes: string[] = [];
  if (prices.failedNetworks.length) {
    footerNotes.push(
      `<div class="fuel-footer-warning">Не удалось обновить: ${escapeHtml(prices.failedNetworks.join(', '))} — показаны предыдущие цены</div>`,
    );
  }
  if (hasStaleFuelCells(summary)) {
    footerNotes.push(
      '<div class="fuel-footer-warning">* — последняя известная цена, топливо временно не найдено</div>',
    );
  }
  const footer = footerNotes.length
    ? `<footer class="fuel-footer">${footerNotes.join('')}</footer>`
    : '';
  return page(`<main class="fuel-sheet fuel-prices" data-image-root>
    <header class="fuel-header">
      <div class="fuel-eyebrow">АЗС · актуальная сводка</div>
      <div class="fuel-updated">${formatFuelDate(prices.fetchedAt)} МСК</div>
    </header>
    <div class="fuel-boards" data-price-layout="typography-stack">${boards.join('')}</div>
    ${footer}
  </main>`);
};

const changeTone = (changes: FuelChange[]): 'up' | 'down' | 'mixed' => {
  const deltas = changes.flatMap((change) =>
    change.kind === 'price_changed' && change.delta != null ? [change.delta] : [],
  );
  if (deltas.length > 0 && deltas.every((delta) => delta > 0)) return 'up';
  if (deltas.length > 0 && deltas.every((delta) => delta < 0)) return 'down';
  return 'mixed';
};

const changeDelta = (change: FuelChange): string => {
  const described = describeChange(change);
  if (change.kind !== 'price_changed' || change.delta == null) {
    return `<span class="fuel-change-delta fuel-change-delta-neutral">${described.delta || 'изменилось'}</span>`;
  }
  const direction = change.delta > 0 ? 'up' : 'down';
  return `<span class="fuel-change-delta fuel-change-delta-${direction}">${change.delta > 0 ? '▲' : '▼'} ${described.delta}</span>`;
};

const changeNetworkHtml = (
  network: FuelNetworkPrices | undefined,
  networkKey: string,
  changes: FuelChange[],
): string => {
  const name = network?.name ?? networkKey;
  const rows = changes.map((change) => {
    const described = describeChange(change);
    return `<div class="fuel-change-row" data-change-row="${escapeHtml(change.fuelKey)}">
      <div class="fuel-change-label">${escapeHtml(change.label)}</div>
      <div class="fuel-change-values">
        <span class="fuel-change-before">${described.before}</span>
        <span class="fuel-change-arrow-small">→</span>
        <span class="fuel-change-after">${described.after}</span><span class="fuel-change-unit">₽/л</span>
      </div>
      ${changeDelta(change)}
    </div>`;
  });
  return `<section class="fuel-change-network" data-change-network="${escapeHtml(networkKey)}">
    ${brandPanel(networkKey, name, 'fuel-change-network-header', '', ' fuel-change-brand-name')}
    <div class="fuel-change-list">${rows.join('')}</div>
  </section>`;
};

export const buildFuelChangesCardHtml = (prices: FuelPrices): string => {
  const changes = prices.changes.filter((change) => change.kind === 'price_changed');
  const changesByNetwork = new Map<string, FuelChange[]>();
  for (const change of changes) {
    changesByNetwork.set(change.network, [...(changesByNetwork.get(change.network) ?? []), change]);
  }
  const tone = changeTone(changes);
  const iconClass =
    tone === 'up' ? 'fuel-arrow-up' : tone === 'down' ? 'fuel-arrow-down' : 'fuel-arrow-mixed';
  const networks = [...changesByNetwork].map(([network, items]) =>
    changeNetworkHtml(
      prices.networks.find((item) => item.network === network),
      network,
      items,
    ),
  );
  return page(`<main class="fuel-sheet fuel-changes" data-image-root data-change-tone="${tone}">
    <div class="fuel-alert-stripe"></div>
    <header class="fuel-change-heading">
      <div class="fuel-change-arrow"><span class="fuel-arrow-icon ${iconClass}"></span></div>
      <div><h1>${changeTitle(changes)}</h1><div class="fuel-change-time">Замечено ${formatFuelDate(prices.fetchedAt)} МСК</div></div>
    </header>
    <div class="fuel-change-networks" data-change-layout="horizontal-panels">${networks.join('')}</div>
  </main>`);
};

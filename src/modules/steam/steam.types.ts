import { z } from 'zod';
import type { ConverterSource } from '../currency/currency.types';
import type { SteamConversionPath } from '../conversion/conversion.types';

const SteamSubSchema = z.object({
  option_text: z.string(),
  price_in_cents_with_discount: z.number(),
  price_in_cents: z.number().optional(),
  percent_savings: z.number().optional(),
  is_free_license: z.boolean().optional(),
});

const SteamPriceOverviewSchema = z.object({
  currency: z.string(),
  initial: z.number(),
  final: z.number(),
  discount_percent: z.number(),
});

const SteamReleaseDateSchema = z.object({
  coming_soon: z.boolean(),
  date: z.string(),
});

const SteamPackageGroupSchema = z.object({
  name: z.string().optional(),
  title: z.string().optional(),
  subs: z.array(SteamSubSchema),
});

const SteamGameDetailsSchema = z.object({
  name: z.string(),
  is_free: z.boolean(),
  header_image: z.string().optional(),
  price_overview: SteamPriceOverviewSchema.optional(),
  release_date: SteamReleaseDateSchema.optional(),
  supported_languages: z.string().optional(),
  package_groups: z.array(SteamPackageGroupSchema).optional().default([]),
  dlc: z.array(z.number()).optional().default([]),
});

export const SteamApiResponseSchema = z.record(
  z.string(),
  z.object({
    success: z.boolean(),
    data: SteamGameDetailsSchema.optional(),
  }),
);

// Ответ IStoreBrowseService/GetItems: у bundle-опций цены приходят строками (int64 в JSON)
export const SteamBrowsePurchaseOptionSchema = z.object({
  packageid: z.number().optional(),
  bundleid: z.number().optional(),
  purchase_option_name: z.string().optional(),
  final_price_in_cents: z.coerce.number().optional(),
  bundle_discount_pct: z.number().optional(),
  price_before_bundle_discount: z.coerce.number().optional(),
  included_game_count: z.number().optional(),
});

export const SteamBrowseItemSchema = z.object({
  success: z.number().optional(),
  purchase_options: z.array(SteamBrowsePurchaseOptionSchema).default([]),
});

export const SteamBrowseResponseSchema = z.object({
  response: z.object({
    store_items: z.array(SteamBrowseItemSchema).default([]),
  }),
});

export type SteamBrowsePurchaseOption = z.infer<typeof SteamBrowsePurchaseOptionSchema>;

export type SteamApiResponse = z.infer<typeof SteamApiResponseSchema>;
export type SteamGameDetails = z.infer<typeof SteamGameDetailsSchema>;

export const REQUEST_DELAY_MS = 1000;
export const BUNDLE_CACHE_TTL_MS = 10 * 60 * 1000;
export const GAME_CACHE_TTL_MS = 10 * 60 * 1000;
export const DLC_CACHE_TTL_MS = 10 * 60 * 1000;
export const STEAM_CACHE_MAX_ENTRIES = 500;

/** Цена в валюте региона без конвертации (то, что кладём в кэш бандлов) */
export interface EditionInfo {
  name: string;
  originalPrice: number | null;
  finalPrice: number;
  discountPercent: number | null;
  isFree: boolean;
  currency: string;
}

/** Цена, дополненная конвертацией по настройкам чата */
export interface ConvertedEdition extends EditionInfo {
  convertedPrice: number | null;
  targetCurrency: string;
  /** Доп. процент (комиссия), уже применённый к convertedPrice */
  extraPercent: number;
}

export interface SteamConversionOptions {
  path: SteamConversionPath;
  targetCurrency: string;
  ratesSource: ConverterSource;
  extraPercent: number;
}

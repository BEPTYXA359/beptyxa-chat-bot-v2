import type { SteamConversionOptions } from './steam.types';
import { TtlCache } from '../../shared/utils/ttl-cache.util';

export interface SteamMessageSnapshot {
  appId: string;
  cc: string;
  options: SteamConversionOptions;
}

/** Редактировать сообщения Telegram может ~48 часов — дольше кэш не имеет смысла */
const MESSAGE_CACHE_TTL_MS = 48 * 60 * 60 * 1000;
const MESSAGE_CACHE_MAX_ENTRIES = 1000;

/** Помнит, какую карточку с какими настройками показывает сообщение, чтобы перерисовка по кнопке не перечитывала настройки */
export class SteamMessageCache {
  private readonly snapshots = new TtlCache<SteamMessageSnapshot>(
    MESSAGE_CACHE_TTL_MS,
    MESSAGE_CACHE_MAX_ENTRIES,
  );

  public set(chatId: number, messageId: number, snapshot: SteamMessageSnapshot): void {
    this.snapshots.set(`${chatId}:${messageId}`, snapshot);
  }

  public get(chatId: number, messageId: number): SteamMessageSnapshot | null {
    return this.snapshots.get(`${chatId}:${messageId}`);
  }
}

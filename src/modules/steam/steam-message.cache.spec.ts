import { describe, expect, it, vi } from 'vitest';
import type { SteamMessageSnapshot } from './steam-message.cache';
import { SteamMessageCache } from './steam-message.cache';

const snapshot = (appId = '100'): SteamMessageSnapshot => ({
  appId,
  cc: 'kz',
  options: {
    path: 'converter',
    targetCurrency: 'RUB',
    ratesSource: 'openexchangerates',
    extraPercent: 2.5,
  },
});

describe('SteamMessageCache', () => {
  it('возвращает сохранённый snapshot по chatId и messageId', () => {
    const cache = new SteamMessageCache();

    cache.set(1, 55, snapshot());
    cache.set(1, 55, snapshot('200'));

    expect(cache.get(1, 55)).toEqual(snapshot('200'));
    expect(cache.get(1, 56)).toBeNull();
    expect(cache.get(2, 55)).toBeNull();
  });

  it('истекает по TTL', () => {
    vi.useFakeTimers();
    const cache = new SteamMessageCache();

    cache.set(1, 55, snapshot());
    vi.advanceTimersByTime(49 * 60 * 60 * 1000);

    expect(cache.get(1, 55)).toBeNull();
    vi.useRealTimers();
  });

  it('вытесняет самые старые записи при переполнении', () => {
    vi.useFakeTimers();
    const cache = new SteamMessageCache();

    for (let messageId = 0; messageId < 1000; messageId++) {
      cache.set(1, messageId, snapshot());
    }
    cache.set(2, 9999, snapshot('300'));

    expect(cache.get(1, 0)).toBeNull();
    expect(cache.get(1, 1)).toEqual(snapshot());
    expect(cache.get(2, 9999)).toEqual(snapshot('300'));
    vi.useRealTimers();
  });
});

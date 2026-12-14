import { afterEach, describe, expect, it, vi } from 'vitest';
import { TtlCache } from './ttl-cache.util';

describe('TtlCache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('отдаёт значение до истечения TTL и null после', () => {
    vi.useFakeTimers();
    const cache = new TtlCache<string>(1_000, 10);

    expect(cache.get('a')).toBeNull();
    cache.set('a', 'value');
    expect(cache.get('a')).toBe('value');

    vi.advanceTimersByTime(999);
    expect(cache.get('a')).toBe('value');
    vi.advanceTimersByTime(1);
    expect(cache.get('a')).toBeNull();
  });

  it('перезапись обновляет значение и начинает TTL заново', () => {
    vi.useFakeTimers();
    const cache = new TtlCache<string>(1_000, 10);

    cache.set('a', 'first');
    vi.advanceTimersByTime(800);
    cache.set('a', 'second');
    vi.advanceTimersByTime(500);

    expect(cache.get('a')).toBe('second');
  });

  it('вытесняет самую старую по вставке запись при переполнении', () => {
    vi.useFakeTimers();
    const cache = new TtlCache<number>(10_000, 2);

    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);

    expect(cache.get('a')).toBeNull();
    expect(cache.get('b')).toBe(2);
    expect(cache.get('c')).toBe(3);
    expect(cache.size).toBe(2);
  });

  it('хранит ложные значения как есть: 0, пустую строку и false', () => {
    const numbers = new TtlCache<number>(1_000, 10);
    const strings = new TtlCache<string>(1_000, 10);
    const flags = new TtlCache<boolean>(1_000, 10);

    numbers.set('zero', 0);
    strings.set('empty', '');
    flags.set('no', false);

    expect(numbers.get('zero')).toBe(0);
    expect(strings.get('empty')).toBe('');
    expect(flags.get('no')).toBe(false);
  });
});

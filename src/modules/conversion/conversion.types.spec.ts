import { describe, expect, it } from 'vitest';

// импорт тянет config, который требует NODE_ENV=development|production (vitest ставит test)
process.env.NODE_ENV = 'development';
const { DEFAULT_CONVERSION_SETTINGS, updateConversionSettingsSchema } =
  await import('./conversion.types');

describe('DEFAULT_CONVERSION_SETTINGS', () => {
  it('дефолты: путь «всё по курсу конвертера», steam-источник независимый OXR, таблицы', () => {
    expect(DEFAULT_CONVERSION_SETTINGS.steam.path).toBe('converter');
    expect(DEFAULT_CONVERSION_SETTINGS.steam.ratesSource).toBe('openexchangerates');
    expect(DEFAULT_CONVERSION_SETTINGS.steam.displayMode).toBe('table');
  });
});

describe('updateConversionSettingsSchema (PATCH)', () => {
  it('не подставляет дефолты в пропущенные steam-поля — иначе PATCH затирает сохранённое', () => {
    const result = updateConversionSettingsSchema.safeParse({ steam: { path: 'steam' } });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.steam).toEqual({ path: 'steam' });
    expect(result.data.steam?.ratesSource).toBeUndefined();
    expect(result.data.steam?.extraPercent).toBeUndefined();
    expect(result.data.steam?.displayMode).toBeUndefined();
  });

  it('принимает только известные режимы отображения Steam', () => {
    expect(
      updateConversionSettingsSchema.safeParse({ steam: { displayMode: 'image' } }).success,
    ).toBe(true);
    expect(
      updateConversionSettingsSchema.safeParse({ steam: { displayMode: 'carousel' } }).success,
    ).toBe(false);
  });

  it('частичный steam-патч валидирует каждое поле по отдельности', () => {
    for (const patch of [
      { ratesSource: 'cbrf' },
      { steam: { region: 'ru' } },
      { steam: { targetCurrency: 'USD' } },
      { steam: { ratesSource: 'tbank' } },
      { steam: { extraPercent: 2.5 } },
      { steam: { displayMode: 'image' } },
    ]) {
      expect(updateConversionSettingsSchema.safeParse(patch).success).toBe(true);
    }
  });
});

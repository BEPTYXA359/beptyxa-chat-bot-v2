import { describe, expect, it, vi } from 'vitest';
import type { ConversionSettingsRepository } from './conversion-settings.repository';
import { ConversionSettingsService } from './conversion-settings.service';
import { DEFAULT_CONVERSION_SETTINGS, type ConversionSettingsDocument } from './conversion.types';

const createService = (document: ConversionSettingsDocument | null) => {
  const repository = {
    getByChat: vi.fn().mockResolvedValue(document),
  } as unknown as ConversionSettingsRepository;
  return new ConversionSettingsService(repository);
};

describe('ConversionSettingsService displayMode', () => {
  it('использует таблицы для старого документа без displayMode', async () => {
    const legacyDocument = {
      chatId: 1,
      ratesSource: 'cbrf',
      steam: {
        region: 'ru',
        targetCurrency: 'RUB',
        path: 'steam',
        ratesSource: 'cbrf',
        extraPercent: 1,
      },
    } as ConversionSettingsDocument;

    const settings = await createService(legacyDocument).getSettings(1);

    expect(settings.steam.displayMode).toBe('table');
  });

  it('сохраняет режим карточки из документа', async () => {
    const document = structuredClone(DEFAULT_CONVERSION_SETTINGS) as ConversionSettingsDocument;
    document.chatId = 1;
    document.steam.displayMode = 'image';

    const settings = await createService(document).getSettings(1);

    expect(settings.steam.displayMode).toBe('image');
  });
});

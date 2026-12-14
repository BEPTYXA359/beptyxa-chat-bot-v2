import { InputFile, type Bot } from 'grammy';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BotContext } from '../../bot/bot.types';
import type { ReminderService } from '../reminder/reminder.service';
import { setupSteamCommands } from './steam.command';
import type { SteamCardService } from './steam-card.service';
import type { EditionInfo } from './steam.types';

process.env.NODE_ENV = 'development';

type SteamHandler = (ctx: BotContext) => Promise<void>;

const rawEdition = (name: string): EditionInfo => ({
  name,
  originalPrice: null,
  finalPrice: 1000,
  discountPercent: null,
  isFree: false,
  currency: 'KZT',
});

const dlcList = (count: number): EditionInfo[] =>
  Array.from({ length: count }, (_, index) => rawEdition(`DLC ${index + 1}`));

const gameInfo = (appId: string) => ({
  editions: [rawEdition(`Game ${appId}`)],
  subscriptions: [],
  dlcIds: [],
  headerImage: null,
  gameName: `Game ${appId}`,
  hasRussianText: false,
  hasRussianVoice: false,
  releaseDate: null,
  isComingSoon: false,
  isGameFree: false,
  currency: 'KZT',
});

const card = (dlcHiddenCount = 0) => ({ image: Buffer.from('png'), dlcHiddenCount });

const createHarness = (displayMode: 'table' | 'image' = 'table') => {
  const hears = vi.fn();
  const bot = { hears, callbackQuery: vi.fn() } as unknown as Bot<BotContext>;
  const steam = {
    getGameInfo: vi.fn((appId: string) => Promise.resolve(gameInfo(appId))),
    getBundlesInfo: vi.fn().mockResolvedValue([]),
    getDlcInfo: vi.fn().mockResolvedValue([rawEdition('DLC 1')]),
    getCachedDlc: vi.fn().mockReturnValue(null),
    convertEditions: vi.fn((editions: EditionInfo[]) =>
      editions.map((item) => ({
        ...item,
        convertedPrice: null,
        targetCurrency: 'RUB',
        extraPercent: 0,
      })),
    ),
    formatBundlesTable: vi.fn().mockReturnValue(''),
    formatDlcPages: vi.fn().mockReturnValue(['dlc-page']),
    formatGameMessage: vi.fn(
      (editions: Array<{ name: string }>) => `message:${editions[0]?.name ?? 'empty'}`,
    ),
    conversionNote: vi.fn().mockReturnValue('conversion-note'),
    parseReleaseDateParts: vi.fn(),
  };
  const conversion = {
    getSettings: vi.fn().mockResolvedValue({
      steam: {
        region: 'kz',
        path: 'converter',
        targetCurrency: 'RUB',
        ratesSource: 'openexchangerates',
        extraPercent: 0,
        displayMode,
      },
    }),
  };
  const steamCardService = {
    render: vi.fn().mockResolvedValue(card()),
    renderDlcPages: vi.fn().mockResolvedValue([Buffer.from('dlc-png')]),
  };
  setupSteamCommands(bot, {} as ReminderService, steamCardService as unknown as SteamCardService);

  const handler = hears.mock.calls[0][1] as SteamHandler;
  const dlcHandler = (bot.callbackQuery as ReturnType<typeof vi.fn>).mock
    .calls[0][1] as SteamHandler;
  const replyWithRichMessage = vi.fn().mockResolvedValue({});
  const replyWithPhoto = vi.fn().mockResolvedValue({ message_id: 99, photo: [{}] });
  const reply = vi.fn().mockResolvedValue({});
  const ctx = {
    chat: { id: 1 },
    from: { id: 2 },
    msg: { message_id: 10, text: '' },
    match: [],
    callbackQuery: {
      message: {
        chat: { id: 1 },
        message_id: 55,
        reply_markup: {
          inline_keyboard: [[{ text: 'Получить цены DLC', callback_data: 'steam_dlc:100' }]],
        },
      },
    },
    startTyping: vi.fn(),
    services: { steam, conversion },
    replyWithRichMessage,
    replyWithPhoto,
    reply,
    answerCallbackQuery: vi.fn().mockResolvedValue({}),
    editMessageReplyMarkup: vi.fn().mockResolvedValue({}),
    editMessageText: vi.fn().mockResolvedValue({}),
    editMessageMedia: vi.fn().mockResolvedValue({}),
  } as unknown as BotContext;

  return {
    handler,
    dlcHandler,
    ctx,
    steam,
    conversion,
    steamCardService,
    replyWithRichMessage,
    replyWithPhoto,
    reply,
  };
};

type Harness = ReturnType<typeof createHarness>;

const withText = (harness: Harness, text: string) => {
  Object.assign(harness.ctx, { match: [text, '100'] });
  Object.assign(harness.ctx.msg, { text });
  return harness;
};

/** Нажали «Получить цены DLC» на сообщении-фото */
const dlcClickOnPhoto = (harness: Harness, appId = '100') => {
  Object.assign(harness.ctx, { match: [`steam_dlc:${appId}`, appId] });
  Object.assign(harness.ctx.callbackQuery.message, { photo: [{}] });
  harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo(appId), dlcIds: [300] });
  return harness;
};

/** Какие DLC ушли в форматирование таблицы — по именам */
const tabledDlcNames = (harness: Harness): string[][] =>
  harness.steam.formatDlcPages.mock.calls.map(([dlcs]) => dlcs.map((dlc) => dlc.name));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Steam links handler', () => {
  it('обрабатывает все ссылки последовательно и отвечает на каждую', async () => {
    const harness = withText(
      createHarness(),
      'https://store.steampowered.com/app/100/a and https://store.steampowered.com/app/200/b',
    );

    await harness.handler(harness.ctx);

    expect(harness.steam.getGameInfo.mock.calls.map(([appId]) => appId)).toEqual(['100', '200']);
    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(2);
    expect(harness.replyWithRichMessage.mock.calls[0][0]).toEqual({
      markdown: 'message:Game 100\n\nconversion-note',
    });
    expect(harness.replyWithRichMessage.mock.calls[1][0]).toEqual({
      markdown: 'message:Game 200\n\nconversion-note',
    });
    expect(harness.conversion.getSettings).toHaveBeenCalledTimes(1);
  });

  it('не удаляет повторяющиеся ссылки', async () => {
    const harness = withText(
      createHarness(),
      'store.steampowered.com/app/100 store.steampowered.com/app/100',
    );

    await harness.handler(harness.ctx);

    expect(harness.steam.getGameInfo).toHaveBeenCalledTimes(2);
    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(2);
  });

  it('продолжает обработку следующих ссылок после ошибки одной игры', async () => {
    const harness = withText(
      createHarness(),
      'store.steampowered.com/app/100 store.steampowered.com/app/200',
    );
    harness.steam.getGameInfo
      .mockRejectedValueOnce(new Error('not found'))
      .mockResolvedValueOnce(gameInfo('200'));

    await harness.handler(harness.ctx);

    expect(harness.reply).toHaveBeenCalledTimes(1);
    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(1);
    expect(harness.replyWithRichMessage.mock.calls[0][0]).toEqual({
      markdown: 'message:Game 200\n\nconversion-note',
    });
  });

  it('в image-режиме отправляет PNG с reply parameters и клавиатурой', async () => {
    const harness = withText(createHarness('image'), 'store.steampowered.com/app/100');

    await harness.handler(harness.ctx);

    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
    const [photo, options] = harness.replyWithPhoto.mock.calls[0];
    expect(photo).toBeInstanceOf(InputFile);
    expect(options).toEqual(
      expect.objectContaining({ reply_parameters: { message_id: 10 }, reply_markup: undefined }),
    );
    expect(harness.replyWithRichMessage).not.toHaveBeenCalled();
  });

  it('сразу отдаёт карточку с DLC, когда цены DLC уже в кэше', async () => {
    const harness = withText(createHarness('image'), 'store.steampowered.com/app/100');
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });
    harness.steam.getCachedDlc.mockReturnValueOnce([rawEdition('DLC 1')]);

    await harness.handler(harness.ctx);

    expect(harness.steamCardService.render).toHaveBeenCalledWith(
      expect.objectContaining({ dlc: [expect.objectContaining({ name: 'DLC 1' })] }),
    );
    expect(harness.steamCardService.render.mock.calls[0][0]).not.toHaveProperty('dlcHiddenCount');
    const [, options] = harness.replyWithPhoto.mock.calls[0];
    // DLC-кнопка не нужна — DLC уже на карточке
    expect(options).toEqual(
      expect.objectContaining({ reply_parameters: { message_id: 10 }, reply_markup: undefined }),
    );
    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
    expect(harness.replyWithRichMessage).not.toHaveBeenCalled();
  });

  it('DLC, не влезшие на карточку по высоте, отправляет таблицей следом', async () => {
    const harness = withText(createHarness('image'), 'store.steampowered.com/app/100');
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });
    harness.steam.getCachedDlc.mockReturnValueOnce(dlcList(5));
    harness.steamCardService.render.mockResolvedValueOnce(card(2));

    await harness.handler(harness.ctx);

    expect(harness.steamCardService.render.mock.calls[0][0].dlc).toHaveLength(5);
    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
    // таблицей уходит только хвост
    expect(tabledDlcNames(harness)).toEqual([['DLC 4', 'DLC 5']]);
    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(1);
    expect(harness.replyWithRichMessage.mock.calls[0][0]).toEqual({ markdown: 'dlc-page' });
  });

  it('если карточка не отправилась, откатывается на таблицы со всеми DLC — без отдельного хвоста', async () => {
    const harness = withText(createHarness('image'), 'store.steampowered.com/app/100');
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });
    harness.steam.getCachedDlc.mockReturnValueOnce(dlcList(5));
    harness.steamCardService.render.mockResolvedValueOnce(card(2));
    harness.replyWithPhoto.mockRejectedValueOnce(new Error('PHOTO_INVALID_DIMENSIONS'));

    await harness.handler(harness.ctx);

    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
    // основное сообщение + страницы всех DLC
    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(2);
    expect(tabledDlcNames(harness)).toEqual([['DLC 1', 'DLC 2', 'DLC 3', 'DLC 4', 'DLC 5']]);
    expect(harness.reply).not.toHaveBeenCalled();
  });

  it('оставляет кнопку DLC, когда цен в кэше нет', async () => {
    const harness = withText(createHarness('image'), 'store.steampowered.com/app/100');
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });

    await harness.handler(harness.ctx);

    expect(harness.steamCardService.render).toHaveBeenCalledWith(
      expect.objectContaining({ dlc: undefined }),
    );
    const [, options] = harness.replyWithPhoto.mock.calls[0];
    expect(options.reply_markup).toEqual({
      inline_keyboard: [[{ text: 'Получить цены DLC', callback_data: 'steam_dlc:100' }]],
    });
  });

  it('в табличном режиме сразу отправляет страницы DLC, когда цены в кэше', async () => {
    const harness = withText(createHarness(), 'store.steampowered.com/app/100');
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });
    harness.steam.getCachedDlc.mockReturnValueOnce([rawEdition('DLC 1')]);

    await harness.handler(harness.ctx);

    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(2);
    const [mainMessage, mainOptions] = harness.replyWithRichMessage.mock.calls[0];
    expect(mainMessage).toEqual({ markdown: 'message:Game 100\n\nconversion-note' });
    // кнопка DLC не нужна — страницы DLC уже отправлены
    expect(mainOptions).toEqual(
      expect.objectContaining({ reply_parameters: { message_id: 10 }, reply_markup: undefined }),
    );
    expect(harness.replyWithRichMessage.mock.calls[1][0]).toEqual({ markdown: 'dlc-page' });
  });

  it('в табличном режиме оставляет кнопку DLC, когда цен в кэше нет', async () => {
    const harness = withText(createHarness(), 'store.steampowered.com/app/100');
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });

    await harness.handler(harness.ctx);

    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(1);
    const [, options] = harness.replyWithRichMessage.mock.calls[0];
    expect(options.reply_markup).toEqual({
      inline_keyboard: [[{ text: 'Получить цены DLC', callback_data: 'steam_dlc:100' }]],
    });
  });

  it('при ошибке renderer возвращает табличный ответ', async () => {
    const harness = withText(createHarness('image'), 'store.steampowered.com/app/100');
    harness.steamCardService.render.mockRejectedValueOnce(new Error('browser failed'));

    await harness.handler(harness.ctx);

    expect(harness.replyWithRichMessage).toHaveBeenCalledWith(
      { markdown: 'message:Game 100\n\nconversion-note' },
      expect.anything(),
    );
    expect(harness.reply).not.toHaveBeenCalled();
  });
});

describe('Steam DLC callback', () => {
  it('перерисовывает карточку с DLC в том же сообщении', async () => {
    const harness = dlcClickOnPhoto(createHarness('image'));
    harness.steam.getDlcInfo.mockImplementationOnce(
      async (_ids, _name, onProgress: (current: number, total: number) => Promise<void>) => {
        await onProgress(1, 1);
        return [rawEdition('DLC 1')];
      },
    );

    await harness.dlcHandler(harness.ctx);

    expect(harness.steam.getBundlesInfo).toHaveBeenCalledTimes(1);
    expect(harness.steamCardService.render).toHaveBeenCalledWith(
      expect.objectContaining({ dlc: [expect.objectContaining({ name: 'DLC 1' })] }),
    );
    expect(harness.steamCardService.render.mock.calls[0][0]).not.toHaveProperty('dlcHiddenCount');
    // кнопка прогресса и «1/1»; финальную клавиатуру ставит editMessageMedia
    expect(harness.ctx.editMessageReplyMarkup).toHaveBeenCalledTimes(2);
    expect(harness.ctx.editMessageMedia).toHaveBeenCalledTimes(1);
    const [media, options] = harness.ctx.editMessageMedia.mock.calls[0];
    expect(media.type).toBe('photo');
    expect(media.media).toBeInstanceOf(InputFile);
    expect(options).toEqual({ reply_markup: { inline_keyboard: [] } });
    expect(harness.ctx.editMessageText).not.toHaveBeenCalled();
    expect(harness.replyWithPhoto).not.toHaveBeenCalled();
    expect(harness.replyWithRichMessage).not.toHaveBeenCalled();
  });

  it('DLC, не влезшие на перерисованную карточку, отправляет таблицей следом', async () => {
    const harness = dlcClickOnPhoto(createHarness('image'));
    harness.steam.getDlcInfo.mockResolvedValueOnce(dlcList(125));
    harness.steamCardService.render.mockResolvedValueOnce(card(5));

    await harness.dlcHandler(harness.ctx);

    expect(harness.steamCardService.render.mock.calls[0][0].dlc).toHaveLength(125);
    expect(harness.ctx.editMessageMedia).toHaveBeenCalledTimes(1);
    expect(tabledDlcNames(harness)).toEqual([
      ['DLC 121', 'DLC 122', 'DLC 123', 'DLC 124', 'DLC 125'],
    ]);
    expect(harness.replyWithRichMessage).toHaveBeenCalledTimes(1);
  });

  it('когда всё влезло, таблиц за карточкой не шлёт', async () => {
    const harness = dlcClickOnPhoto(createHarness('image'));
    harness.steam.getDlcInfo.mockResolvedValueOnce(dlcList(60));

    await harness.dlcHandler(harness.ctx);

    expect(harness.ctx.editMessageMedia).toHaveBeenCalledTimes(1);
    expect(harness.steam.formatDlcPages).not.toHaveBeenCalled();
    expect(harness.replyWithRichMessage).not.toHaveBeenCalled();
  });

  it('перерисовывает карточку по кешу сообщения без перечитывания настроек', async () => {
    const harness = withText(createHarness('image'), 'store.steampowered.com/app/100');
    await harness.handler(harness.ctx);
    expect(harness.conversion.getSettings).toHaveBeenCalledTimes(1);

    harness.steam.getDlcInfo.mockResolvedValueOnce([rawEdition('DLC 1')]);
    Object.assign(harness.ctx, { match: ['steam_dlc:100', '100'] });
    Object.assign(harness.ctx.callbackQuery.message, {
      chat: { id: 1 },
      message_id: 99,
      photo: [{}],
    });
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });

    await harness.dlcHandler(harness.ctx);

    expect(harness.conversion.getSettings).toHaveBeenCalledTimes(1);
    expect(harness.ctx.editMessageMedia).toHaveBeenCalledTimes(1);
    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
  });

  it('при невозможности редактирования отправляет готовую карточку новым сообщением', async () => {
    const harness = dlcClickOnPhoto(createHarness('image'));
    harness.ctx.editMessageMedia.mockRejectedValueOnce(new Error("message can't be edited"));

    await harness.dlcHandler(harness.ctx);

    expect(harness.ctx.editMessageMedia).toHaveBeenCalledTimes(1);
    expect(harness.steamCardService.render).toHaveBeenCalledTimes(1);
    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
    const [photo, options] = harness.replyWithPhoto.mock.calls[0];
    expect(photo).toBeInstanceOf(InputFile);
    expect(options).toEqual({ reply_markup: { inline_keyboard: [] } });
    expect(harness.replyWithRichMessage).not.toHaveBeenCalled();
    expect(harness.ctx.editMessageText).not.toHaveBeenCalled();
  });

  it('новое сообщение с карточкой запоминает настройки — повторная кнопка не читает их снова', async () => {
    const harness = dlcClickOnPhoto(createHarness('image'));
    harness.ctx.editMessageMedia.mockRejectedValueOnce(new Error("message can't be edited"));
    harness.replyWithPhoto.mockResolvedValueOnce({ message_id: 777, photo: [{}] });

    await harness.dlcHandler(harness.ctx);
    expect(harness.conversion.getSettings).toHaveBeenCalledTimes(1);

    harness.steam.getDlcInfo.mockResolvedValueOnce([rawEdition('DLC 2')]);
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [400] });
    Object.assign(harness.ctx.callbackQuery.message, { message_id: 777 });
    harness.ctx.editMessageReplyMarkup.mockClear();

    await harness.dlcHandler(harness.ctx);

    expect(harness.conversion.getSettings).toHaveBeenCalledTimes(1);
    expect(harness.ctx.editMessageMedia).toHaveBeenCalledTimes(2);
  });

  it('когда Telegram не принимает карточку с DLC ни заменой, ни новым сообщением — DLC уходят таблицей', async () => {
    const harness = dlcClickOnPhoto(createHarness('image'));
    harness.ctx.editMessageMedia.mockRejectedValueOnce(new Error('PHOTO_INVALID_DIMENSIONS'));
    harness.replyWithPhoto.mockRejectedValueOnce(new Error('PHOTO_INVALID_DIMENSIONS'));

    await harness.dlcHandler(harness.ctx);

    expect(harness.ctx.editMessageMedia).toHaveBeenCalledTimes(1);
    // кнопка прогресса и снятие кнопки с исходного фото
    expect(harness.ctx.editMessageReplyMarkup).toHaveBeenCalledTimes(2);
    expect(harness.ctx.editMessageReplyMarkup.mock.calls[1][0]).toEqual({
      reply_markup: { inline_keyboard: [] },
    });
    expect(harness.steamCardService.renderDlcPages).not.toHaveBeenCalled();
    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
    expect(harness.replyWithRichMessage).toHaveBeenCalledWith({ markdown: 'dlc-page' });
  });

  it('при ошибке перерисовки сразу отправляет DLC таблицей', async () => {
    const harness = dlcClickOnPhoto(createHarness('image'));
    harness.steamCardService.render.mockRejectedValueOnce(new Error('browser failed'));

    await harness.dlcHandler(harness.ctx);

    expect(harness.ctx.editMessageMedia).not.toHaveBeenCalled();
    expect(harness.steamCardService.renderDlcPages).not.toHaveBeenCalled();
    expect(harness.replyWithPhoto).not.toHaveBeenCalled();
    expect(harness.replyWithRichMessage).toHaveBeenCalledWith({ markdown: 'dlc-page' });
    expect(harness.ctx.editMessageText).not.toHaveBeenCalled();
  });

  it('сохраняет обновление основного сообщения для табличного режима', async () => {
    const harness = createHarness();
    Object.assign(harness.ctx, { match: ['steam_dlc:100', '100'] });
    harness.steam.getGameInfo.mockResolvedValueOnce({ ...gameInfo('100'), dlcIds: [300] });

    await harness.dlcHandler(harness.ctx);

    expect(harness.ctx.editMessageText).toHaveBeenCalledTimes(1);
    expect(harness.steam.getBundlesInfo).toHaveBeenCalledOnce();
    expect(harness.steamCardService.render).not.toHaveBeenCalled();
    expect(harness.steamCardService.renderDlcPages).not.toHaveBeenCalled();
    expect(harness.replyWithRichMessage).toHaveBeenCalledWith({ markdown: 'dlc-page' });
  });
});

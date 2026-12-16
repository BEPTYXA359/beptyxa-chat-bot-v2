import { InputFile, type Bot } from 'grammy';
import { describe, expect, it, vi } from 'vitest';
import type { BotContext } from '../../bot/bot.types';
import type { CarPlateCardService } from './car-plate-card.service';
import type { CarPlateService } from './car-plate.service';
import { setupCarPlateCommands } from './car-plate.command';

type PlateHandler = (ctx: BotContext) => Promise<void>;

const createHarness = (
  searchResult = { plates: [{ plate: 'М777ММ77', name: 'Витя' }], total: 1 },
) => {
  const command = vi.fn();
  const hears = vi.fn();
  const bot = { command, hears } as unknown as Bot<BotContext>;
  const carPlateService = {
    searchPlates: vi.fn().mockResolvedValue(searchResult),
  };
  const cardService = {
    render: vi.fn().mockResolvedValue([Buffer.from('png')]),
  };
  setupCarPlateCommands(
    bot,
    carPlateService as unknown as Pick<CarPlateService, 'searchPlates'>,
    cardService as unknown as Pick<CarPlateCardService, 'render'>,
  );

  const reply = vi.fn().mockResolvedValue({});
  const replyWithPhoto = vi.fn().mockResolvedValue({ message_id: 99 });
  const ctx = {
    chat: { id: -100123 },
    msg: { message_id: 10 },
    startTyping: vi.fn(),
    reply,
    replyWithPhoto,
  } as unknown as BotContext;

  return {
    trigger: hears.mock.calls[0][0] as RegExp,
    wordHandler: hears.mock.calls[0][1] as PlateHandler,
    commandHandler: command.mock.calls[0][1] as PlateHandler,
    ctx,
    carPlateService,
    cardService,
    reply,
    replyWithPhoto,
  };
};

type Harness = ReturnType<typeof createHarness>;

/** Запрос словом «автономер <запрос>» */
const byWord = (harness: Harness, text: string) => {
  const match = harness.trigger.exec(text);
  if (!match) throw new Error(`«${text}» не срабатывает на триггер`);
  Object.assign(harness.ctx, { match });
  return harness.wordHandler(harness.ctx);
};

/** Запрос командой /plates <запрос>: grammY отдаёт аргументы строкой */
const byCommand = (harness: Harness, args: string) => {
  Object.assign(harness.ctx, { match: args });
  return harness.commandHandler(harness.ctx);
};

describe('триггер «автономер»', () => {
  it('срабатывает на слово в начале сообщения и без него не срабатывает', () => {
    const { trigger } = createHarness();

    expect(trigger.exec('автономер')?.[1]).toBeUndefined();
    expect(trigger.exec('АВТОНОМЕР м777мм77')?.[1]).toBe('м777мм77');
    expect(trigger.exec('автономер\nводила')?.[1]).toBe('водила');
    expect(trigger.exec('автономера забыл')).toBeNull();
    expect(trigger.exec('скажи автономер 777')).toBeNull();
    expect(trigger.exec('авто номер')).toBeNull();
  });
});

describe('команда автономеров', () => {
  it('ищет в текущем чате и отвечает картинкой на сообщение запроса', async () => {
    const harness = createHarness();

    await byWord(harness, 'автономер  m777mm77 ');

    expect(harness.ctx.startTyping).toHaveBeenCalled();
    expect(harness.carPlateService.searchPlates).toHaveBeenCalledWith(-100123, 'm777mm77');
    expect(harness.cardService.render).toHaveBeenCalledWith([{ plate: 'М777ММ77', name: 'Витя' }]);
    expect(harness.replyWithPhoto).toHaveBeenCalledWith(expect.any(InputFile), {
      reply_parameters: { message_id: 10 },
    });
    expect(harness.reply).not.toHaveBeenCalled();
  });

  it('/plates — тот же поиск', async () => {
    const harness = createHarness();

    await byCommand(harness, '  водила ');

    expect(harness.carPlateService.searchPlates).toHaveBeenCalledWith(-100123, 'водила');
    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(1);
  });

  it('без запроса — все номера чата', async () => {
    const harness = createHarness();

    await byWord(harness, 'автономер');

    expect(harness.carPlateService.searchPlates).toHaveBeenCalledWith(-100123, '');
    expect(harness.cardService.render).toHaveBeenCalledTimes(1);
  });

  it('в чате без номеров — подсказка про Mini App, без рендера', async () => {
    const harness = createHarness({ plates: [], total: 0 });

    await byWord(harness, 'автономер 777');

    expect(harness.replyWithPhoto).not.toHaveBeenCalled();
    expect(harness.cardService.render).not.toHaveBeenCalled();
    expect(harness.reply).toHaveBeenCalledWith(
      expect.stringContaining('нет сохранённых номеров'),
      expect.objectContaining({ reply_parameters: { message_id: 10 } }),
    );
  });

  it('ничего не найдено — текст, без рендера', async () => {
    const harness = createHarness({ plates: [], total: 3 });

    await byWord(harness, 'автономер з999зз');

    expect(harness.cardService.render).not.toHaveBeenCalled();
    expect(harness.reply).toHaveBeenCalledWith(
      expect.stringContaining('Ничего не найдено'),
      expect.any(Object),
    );
  });

  it('несколько картинок — несколькими фото, ответом на запрос только первая', async () => {
    const harness = createHarness();
    harness.cardService.render.mockResolvedValue([Buffer.from('1'), Buffer.from('2')]);

    await byWord(harness, 'автономер');

    expect(harness.replyWithPhoto).toHaveBeenCalledTimes(2);
    expect(harness.replyWithPhoto.mock.calls[0][1]).toEqual({
      reply_parameters: { message_id: 10 },
    });
    expect(harness.replyWithPhoto.mock.calls[1][1]).toEqual({});
  });

  it('рендер недоступен — номера списком текстом', async () => {
    const harness = createHarness({
      plates: [
        { plate: 'М777ММ77', name: 'Витя' },
        { plate: 'А123ВС777', name: '<Саня>' },
      ],
      total: 2,
    });
    harness.cardService.render.mockRejectedValue(new Error('Chromium упал'));

    await byWord(harness, 'автономер');

    expect(harness.replyWithPhoto).not.toHaveBeenCalled();
    expect(harness.reply).toHaveBeenCalledWith(
      'М777ММ77 — Витя\nА123ВС777 — <Саня>',
      expect.objectContaining({ reply_parameters: { message_id: 10 } }),
    );
  });

  it('ошибка поиска — сообщение об ошибке', async () => {
    const harness = createHarness();
    harness.carPlateService.searchPlates.mockRejectedValue(new Error('Mongo недоступен'));

    await byWord(harness, 'автономер');

    expect(harness.reply).toHaveBeenCalledWith('Произошла системная ошибка при поиске номеров');
    expect(harness.cardService.render).not.toHaveBeenCalled();
  });
});

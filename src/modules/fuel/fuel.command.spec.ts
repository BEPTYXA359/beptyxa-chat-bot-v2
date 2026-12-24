import { Bot, GrammyError, InputFile } from 'grammy';
import { describe, expect, it, vi } from 'vitest';
import type { BotContext } from '../../bot/bot.types';
import { buildFuelPrices } from './fuel.service';
import { setupFuelCommands } from './fuel.command';
import { change, snapshot } from './fuel.fixtures';
import type { FuelPrices } from './fuel.types';

type FuelHandler = (ctx: BotContext) => Promise<void>;

const prices = () =>
  buildFuelPrices(
    snapshot({
      hasChanges: true,
      changes: [change({ fuelKey: '92_ecto', delta: 0.5, label: 'АИ-92 ЭКТО' })],
    }),
    new Map(),
  );

const createHarness = (
  result: FuelPrices | null,
  error?: Error,
  displayMode: 'table' | 'image' = 'table',
) => {
  const command = vi.fn();
  const hears = vi.fn();
  const bot = { command, hears } as unknown as Bot<BotContext>;
  const service = {
    getPrices: error ? vi.fn().mockRejectedValue(error) : vi.fn().mockResolvedValue(result),
    getSettings: vi.fn().mockResolvedValue({
      enabled: false,
      pricesDisplayMode: displayMode,
      changesDisplayMode: 'table',
    }),
  };
  const cardService = { renderPrices: vi.fn().mockResolvedValue(Buffer.from('png')) };
  setupFuelCommands(bot, service as never, cardService as never);

  const api = {
    sendRichMessage: vi.fn().mockResolvedValue({}),
    sendMessage: vi.fn().mockResolvedValue({}),
  };
  const reply = vi.fn().mockResolvedValue({});
  const replyWithPhoto = vi.fn().mockResolvedValue({});
  const ctx = {
    chat: { id: -100123 },
    msg: { message_id: 10 },
    api,
    reply,
    replyWithPhoto,
    startTyping: vi.fn(),
  } as unknown as BotContext;

  return {
    trigger: hears.mock.calls[0][0] as RegExp,
    wordHandler: hears.mock.calls[0][1] as FuelHandler,
    commandHandler: command.mock.calls[0][1] as FuelHandler,
    ctx,
    api,
    service,
    cardService,
    reply,
    replyWithPhoto,
  };
};

type Harness = ReturnType<typeof createHarness>;

/** Запрос командой /fuel: grammY отдаёт аргументы строкой */
const byCommand = (harness: Harness) => {
  Object.assign(harness.ctx, { match: '' });
  return harness.commandHandler(harness.ctx);
};

/** Запрос словом «топливо» */
const byWord = (harness: Harness, text: string) => {
  const match = harness.trigger.exec(text);
  if (!match) throw new Error(`«${text}» не срабатывает на триггер`);
  return harness.wordHandler(harness.ctx);
};

describe('триггер «топливо»', () => {
  it('срабатывает только на слово целиком', () => {
    const { trigger } = createHarness(null);
    expect(trigger.exec('топливо')).toBeTruthy();
    expect(trigger.exec('ТОПЛИВО')).toBeTruthy();
    expect(trigger.exec('топливо 92')).toBeNull();
    expect(trigger.exec('покажи топливо')).toBeNull();
    expect(trigger.exec('автотопливо')).toBeNull();
  });
});

describe('ответ с ценами', () => {
  it('рисует rich-таблицу, отвечая на запрос', async () => {
    const harness = createHarness(prices());
    await byCommand(harness);
    const [chatId, richMessage, other] = harness.api.sendRichMessage.mock.calls[0];
    expect(chatId).toBe(-100123);
    expect(richMessage.html).toContain('<h2>⛽ Цены на топливо</h2>');
    expect(other).toEqual({ reply_parameters: { message_id: 10 } });
    expect(harness.api.sendMessage).not.toHaveBeenCalled();
  });

  it('при отказе rich-формата шлёт те же цены обычным HTML', async () => {
    const harness = createHarness(prices());
    harness.api.sendRichMessage.mockRejectedValue(
      new GrammyError(
        'error',
        { ok: false, error_code: 400, description: 'error' },
        'sendRichMessage',
        {},
      ),
    );
    await byWord(harness, 'топливо');
    expect(harness.api.sendMessage).toHaveBeenCalledTimes(1);
    expect(harness.api.sendMessage.mock.calls[0][1]).toContain('<pre>');
  });

  it('в режиме карточки рендерит и отправляет PNG ответом на запрос', async () => {
    const harness = createHarness(prices(), undefined, 'image');

    await byCommand(harness);

    expect(harness.service.getSettings).toHaveBeenCalledWith(-100123);
    expect(harness.cardService.renderPrices).toHaveBeenCalledWith(expect.any(Object));
    expect(harness.replyWithPhoto).toHaveBeenCalledWith(expect.any(InputFile), {
      reply_parameters: { message_id: 10 },
    });
    expect(harness.api.sendRichMessage).not.toHaveBeenCalled();
  });

  it('при ошибке рендера карточки отправляет обычную таблицу', async () => {
    const harness = createHarness(prices(), undefined, 'image');
    harness.cardService.renderPrices.mockRejectedValue(new Error('Chromium unavailable'));

    await byWord(harness, 'топливо');

    expect(harness.replyWithPhoto).not.toHaveBeenCalled();
    expect(harness.api.sendRichMessage).toHaveBeenCalledTimes(1);
  });

  it('при ошибке отправки карточки отправляет обычную таблицу', async () => {
    const harness = createHarness(prices(), undefined, 'image');
    harness.replyWithPhoto.mockRejectedValue(new Error('PHOTO_INVALID_DIMENSIONS'));

    await byCommand(harness);

    expect(harness.api.sendRichMessage).toHaveBeenCalledTimes(1);
  });

  it('при ошибке чтения настроек отправляет таблицу по умолчанию', async () => {
    const harness = createHarness(prices(), undefined, 'image');
    harness.service.getSettings.mockRejectedValue(new Error('Mongo unavailable'));

    await byCommand(harness);

    expect(harness.cardService.renderPrices).not.toHaveBeenCalled();
    expect(harness.api.sendRichMessage).toHaveBeenCalledTimes(1);
    expect(harness.reply).not.toHaveBeenCalledWith(expect.stringContaining('системная ошибка'));
  });

  it('объясняет, что цены ещё не собраны', async () => {
    const harness = createHarness(null);
    await byCommand(harness);
    expect(harness.reply).toHaveBeenCalledWith(expect.stringContaining('ещё не собраны'), {
      reply_parameters: { message_id: 10 },
    });
  });

  it('сообщает о системной ошибке', async () => {
    const harness = createHarness(null, new Error('boom'));
    await byCommand(harness);
    expect(harness.reply).toHaveBeenCalledWith(expect.stringContaining('системная ошибка'));
  });
});

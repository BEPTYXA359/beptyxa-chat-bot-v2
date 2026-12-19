import { Bot, GrammyError } from 'grammy';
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

const createHarness = (result: FuelPrices | null, error?: Error) => {
  const command = vi.fn();
  const hears = vi.fn();
  const bot = { command, hears } as unknown as Bot<BotContext>;
  const service = {
    getPrices: error ? vi.fn().mockRejectedValue(error) : vi.fn().mockResolvedValue(result),
  };
  setupFuelCommands(bot, service as never);

  const api = {
    sendRichMessage: vi.fn().mockResolvedValue({}),
    sendMessage: vi.fn().mockResolvedValue({}),
  };
  const reply = vi.fn().mockResolvedValue({});
  const ctx = {
    chat: { id: -100123 },
    msg: { message_id: 10 },
    api,
    reply,
    startTyping: vi.fn(),
  } as unknown as BotContext;

  return {
    trigger: hears.mock.calls[0][0] as RegExp,
    wordHandler: hears.mock.calls[0][1] as FuelHandler,
    commandHandler: command.mock.calls[0][1] as FuelHandler,
    ctx,
    api,
    reply,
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

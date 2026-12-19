import { Bot } from 'grammy';
import { BotContext } from '../../bot/bot.types';
import { logger } from '../../shared/logger';
import { sendRichWithFallback } from '../../shared/utils/rich-message.util';
import { formatFuelPrices } from './fuel.formatter';
import type { FuelService } from './fuel.service';

/** «топливо» — слово должно занимать всё сообщение, иначе перехватим обычную беседу */
const FUEL_WORD_TRIGGER = /^топливо$/i;

const NO_PRICES_MESSAGE = 'Цены на топливо ещё не собраны — попробуйте позже';

export const setupFuelCommands = (
  bot: Bot<BotContext>,
  service: Pick<FuelService, 'getPrices'>,
): void => {
  bot.command('fuel', (ctx) => sendPrices(ctx, service));
  bot.hears(FUEL_WORD_TRIGGER, (ctx) => sendPrices(ctx, service));
};

/** Актуальные цены всех сетей одной rich-таблицей */
const sendPrices = async (
  ctx: BotContext,
  service: Pick<FuelService, 'getPrices'>,
): Promise<void> => {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  const reply = ctx.msg ? { reply_parameters: { message_id: ctx.msg.message_id } } : {};

  try {
    const prices = await service.getPrices();
    if (!prices) {
      await ctx.reply(NO_PRICES_MESSAGE, reply);
      return;
    }
    await sendRichWithFallback(ctx.api, chatId, formatFuelPrices(prices), reply);
  } catch (error) {
    logger.error({ err: error }, 'Ошибка в команде топлива');
    await ctx.reply('Произошла системная ошибка при получении цен на топливо');
  }
};

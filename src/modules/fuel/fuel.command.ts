import { Bot, InputFile } from 'grammy';
import { BotContext } from '../../bot/bot.types';
import { logger } from '../../shared/logger';
import { sendRichWithFallback } from '../../shared/utils/rich-message.util';
import { formatFuelPrices } from './fuel.formatter';
import type { FuelService } from './fuel.service';
import type { FuelCardService } from './fuel-card.service';

/** «топливо» — слово должно занимать всё сообщение, иначе перехватим обычную беседу */
const FUEL_WORD_TRIGGER = /^топливо$/i;

const NO_PRICES_MESSAGE = 'Цены на топливо ещё не собраны — попробуйте позже';

export const setupFuelCommands = (
  bot: Bot<BotContext>,
  service: Pick<FuelService, 'getPrices' | 'getSettings'>,
  cards: Pick<FuelCardService, 'renderPrices'>,
): void => {
  bot.command('fuel', (ctx) => sendPrices(ctx, service, cards));
  bot.hears(FUEL_WORD_TRIGGER, (ctx) => sendPrices(ctx, service, cards));
};

/** Актуальные цены всех сетей в выбранном чатом формате */
const sendPrices = async (
  ctx: BotContext,
  service: Pick<FuelService, 'getPrices' | 'getSettings'>,
  cards: Pick<FuelCardService, 'renderPrices'>,
): Promise<void> => {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  const reply = ctx.msg ? { reply_parameters: { message_id: ctx.msg.message_id } } : {};

  try {
    const [prices, settings] = await Promise.all([
      service.getPrices(),
      service.getSettings(chatId).catch((error: unknown) => {
        logger.error({ err: error, chatId }, 'Не удалось прочитать настройки топлива');
        return null;
      }),
    ]);
    if (!prices) {
      await ctx.reply(NO_PRICES_MESSAGE, reply);
      return;
    }
    if (settings?.pricesDisplayMode === 'image') {
      try {
        const image = await cards.renderPrices(prices);
        await ctx.replyWithPhoto(new InputFile(image, 'fuel-prices.png'), reply);
        return;
      } catch (error) {
        logger.error({ err: error }, 'Не удалось отправить карточку цен на топливо');
      }
    }
    await sendRichWithFallback(ctx.api, chatId, formatFuelPrices(prices), reply);
  } catch (error) {
    logger.error({ err: error }, 'Ошибка в команде топлива');
    await ctx.reply('Произошла системная ошибка при получении цен на топливо');
  }
};

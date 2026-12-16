import { Bot, InputFile } from 'grammy';
import { BotContext } from '../../bot/bot.types';
import { logger } from '../../shared/logger';
import { splitMessage } from '../../shared/utils/text.util';
import type { PlateCardData } from './car-plate-card.layout';
import type { CarPlateCardService } from './car-plate-card.service';
import type { CarPlateService } from './car-plate.service';

/** «автономер», «автономер м777мм77» — слово должно начинать сообщение и стоять отдельно */
const PLATE_WORD_TRIGGER = /^автономер(?:\s+([\s\S]*))?$/i;

const NO_PLATES_MESSAGE = 'В этом чате пока нет сохранённых номеров. Добавить — через /app';
const NOTHING_FOUND_MESSAGE = 'Ничего не найдено. Попробуй часть номера или имени: «автономер 777»';

export const setupCarPlateCommands = (
  bot: Bot<BotContext>,
  carPlateService: Pick<CarPlateService, 'searchPlates'>,
  cardService: Pick<CarPlateCardService, 'render'>,
): void => {
  bot.command('plates', (ctx) => searchPlates(ctx, carPlateService, cardService, ctx.match));
  bot.hears(PLATE_WORD_TRIGGER, (ctx) =>
    searchPlates(ctx, carPlateService, cardService, ctx.match[1] ?? ''),
  );
};

/** Номера текущего чата одной картинкой — все или подходящие под запрос */
const searchPlates = async (
  ctx: BotContext,
  carPlateService: Pick<CarPlateService, 'searchPlates'>,
  cardService: Pick<CarPlateCardService, 'render'>,
  rawQuery: string,
): Promise<void> => {
  const chatId = ctx.chat?.id;
  const messageId = ctx.msg?.message_id;
  if (chatId === undefined || messageId === undefined) return;

  try {
    ctx.startTyping();

    const query = rawQuery.trim();
    const { plates, total } = await carPlateService.searchPlates(chatId, query);
    if (total === 0) {
      await ctx.reply(NO_PLATES_MESSAGE, { reply_parameters: { message_id: messageId } });
      return;
    }
    if (plates.length === 0) {
      await ctx.reply(NOTHING_FOUND_MESSAGE, { reply_parameters: { message_id: messageId } });
      return;
    }

    await replyWithPlates(ctx, cardService, plates, messageId);
  } catch (error) {
    logger.error({ err: error }, 'Ошибка в команде автономеров');
    await ctx.reply('Произошла системная ошибка при поиске номеров');
  }
};

/** Фото с карточками номеров; если рендер недоступен — те же номера списком текстом */
const replyWithPlates = async (
  ctx: BotContext,
  cardService: Pick<CarPlateCardService, 'render'>,
  plates: PlateCardData[],
  messageId: number,
): Promise<void> => {
  let images: Buffer[];
  try {
    images = await cardService.render(plates);
  } catch (error) {
    logger.error({ err: error }, 'Ошибка рендера карточек номеров');
    const list = plates.map((plate) => `${plate.plate} — ${plate.name}`).join('\n');
    const messages = splitMessage(list);
    for (const [index, message] of messages.entries()) {
      await ctx.reply(
        message,
        index === 0 ? { reply_parameters: { message_id: messageId } } : undefined,
      );
    }
    return;
  }

  for (const [index, image] of images.entries()) {
    await ctx.replyWithPhoto(new InputFile(image, `plates-${index + 1}.png`), {
      // отвечаем на запрос только первой картинкой
      ...(index === 0 && { reply_parameters: { message_id: messageId } }),
    });
  }
};

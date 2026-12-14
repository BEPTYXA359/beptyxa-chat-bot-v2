import { InputFile, Bot } from 'grammy';
import type { InlineKeyboardMarkup } from 'grammy/types';
import { BotContext } from '../../bot/bot.types';
import { logger } from '../../shared/logger';
import { ReminderService } from '../reminder/reminder.service';
import { SteamCardService, type SteamCardRenderResult } from './steam-card.service';
import { SteamMessageCache } from './steam-message.cache';
import { SteamService } from './steam.service';
import type { EditionInfo, SteamConversionOptions } from './steam.types';
import type { SteamDisplayMode } from '../conversion/conversion.types';

const STEAM_LINK_REGEX = /store\.steampowered\.com\/app\/(\d+)/i;
const STEAM_LINKS_REGEX = /store\.steampowered\.com\/app\/(\d+)/gi;
const STEAM_DLC_REGEX = /^steam_dlc:(\d+)$/;
const STEAM_REMINDER_REGEX = /^steam_reminder:(\d+)$/;

type GameInfo = Awaited<ReturnType<SteamService['getGameInfo']>>;
type KeyboardRow = InlineKeyboardMarkup['inline_keyboard'][number];

interface SteamConversionContext {
  cc: string;
  options: SteamConversionOptions;
  displayMode: SteamDisplayMode;
}

export const extractSteamAppIds = (text: string): string[] =>
  Array.from(text.matchAll(STEAM_LINKS_REGEX), (match) => match[1]).filter(
    (appId): appId is string => Boolean(appId),
  );

const getConversionContext = async (ctx: BotContext): Promise<SteamConversionContext> => {
  const chatId = ctx.chat?.id ?? ctx.from?.id ?? 0;
  const settings = await ctx.services.conversion.getSettings(chatId);
  return {
    cc: settings.steam.region,
    options: {
      path: settings.steam.path,
      targetCurrency: settings.steam.targetCurrency,
      ratesSource: settings.steam.ratesSource,
      extraPercent: settings.steam.extraPercent,
    },
    displayMode: settings.steam.displayMode,
  };
};

/** Футер с путём конвертации — только если конвертировать вообще есть во что */
const conversionNote = (
  steam: SteamService,
  regionCurrency: string,
  options: SteamConversionOptions,
): string =>
  regionCurrency.toUpperCase() === options.targetCurrency.toUpperCase()
    ? ''
    : '\n\n' + steam.conversionNote(options);

const rowHasCallbackData = (row: KeyboardRow, callbackData: string): boolean =>
  row.some((button) => 'callback_data' in button && button.callback_data === callbackData);

const buildGameKeyboard = (
  steam: SteamService,
  appId: string,
  info: Pick<GameInfo, 'releaseDate' | 'isComingSoon' | 'dlcIds'>,
  options?: { includeDlc?: boolean },
) => {
  const rows: { text: string; callback_data: string }[][] = [];

  const releaseParts = info.releaseDate ? steam.parseReleaseDateParts(info.releaseDate) : null;
  if (info.isComingSoon && releaseParts) {
    rows.push([{ text: '🔔 Напомнить о выходе', callback_data: `steam_reminder:${appId}` }]);
  }

  if (options?.includeDlc !== false && info.dlcIds.length > 0) {
    rows.push([{ text: 'Получить цены DLC', callback_data: `steam_dlc:${appId}` }]);
  }

  return rows.length > 0 ? { inline_keyboard: rows } : undefined;
};

/** DLC таблицей — сообщениями не длиннее лимита Telegram */
const replyWithDlcTables = async (ctx: BotContext, pages: string[]): Promise<void> => {
  for (const page of pages) {
    await ctx.replyWithRichMessage({ markdown: page });
  }
};

/** Хвост DLC, не влезший на карточку, — таблицей следом; неудача не должна ломать уже отправленную карточку */
const replyWithHiddenDlc = async (
  steam: SteamService,
  ctx: BotContext,
  hiddenDlc: EditionInfo[],
  options: SteamConversionOptions,
  appId: string,
): Promise<void> => {
  if (hiddenDlc.length === 0) return;
  try {
    await replyWithDlcTables(ctx, steam.formatDlcPages(steam.convertEditions(hiddenDlc, options)));
  } catch (error) {
    logger.warn({ err: error, appId }, 'Не удалось отправить не влезшие на карточку DLC таблицей');
  }
};

export const setupSteamCommands = (
  bot: Bot<BotContext>,
  reminderService: ReminderService,
  steamCardService: SteamCardService,
) => {
  const messageCache = new SteamMessageCache();

  bot.hears(STEAM_LINK_REGEX, async (ctx) => {
    const appIds = extractSteamAppIds(ctx.msg.text ?? '');
    if (appIds.length === 0) return;

    ctx.startTyping();

    try {
      const { cc, options, displayMode } = await getConversionContext(ctx);
      const steam = ctx.services.steam;

      for (const appId of appIds) {
        try {
          const info = await steam.getGameInfo(appId, cc);
          const bundles = await steam.getBundlesInfo(appId, info.gameName, cc);
          const editions = steam.convertEditions(info.editions, options);
          const subscriptions = steam.convertEditions(info.subscriptions, options);
          const convertedBundles = steam.convertEditions(bundles, options);
          const bundlesSection =
            convertedBundles.length > 0 ? steam.formatBundlesTable(convertedBundles) : '';
          const note = conversionNote(steam, info.currency, options);
          const message =
            steam.formatGameMessage(
              editions,
              subscriptions,
              info.headerImage,
              info.gameName,
              info.hasRussianText,
              info.releaseDate,
              info.isComingSoon,
              info.isGameFree,
            ) +
            bundlesSection +
            note;

          if (!message.trim()) {
            await ctx.reply('Информация о ценах не найдена.', {
              reply_parameters: { message_id: ctx.msg.message_id },
            });
            continue;
          }

          const cachedDlc = steam.getCachedDlc(info.dlcIds, cc);
          const replyMarkup = buildGameKeyboard(steam, appId, info, {
            includeDlc: !cachedDlc,
          });

          if (displayMode === 'image') {
            let cardSent = false;
            let hiddenDlc: EditionInfo[] = [];
            try {
              const { image, dlcHiddenCount } = await steamCardService.render({
                info,
                editions,
                subscriptions,
                bundles: convertedBundles,
                dlc: cachedDlc ? steam.convertEditions(cachedDlc, options) : undefined,
                options,
              });
              const sent = await ctx.replyWithPhoto(new InputFile(image, `steam-${appId}.png`), {
                reply_parameters: { message_id: ctx.msg.message_id },
                reply_markup: replyMarkup,
              });
              const sentMessageId = sent?.message_id;
              const chatId = ctx.chat?.id;
              if (sentMessageId && chatId) {
                messageCache.set(chatId, sentMessageId, { appId, cc, options });
              }
              hiddenDlc = cachedDlc && dlcHiddenCount > 0 ? cachedDlc.slice(-dlcHiddenCount) : [];
              cardSent = true;
            } catch (error) {
              logger.error(
                { err: error, appId },
                'Не удалось отправить Steam-карточку, возвращаем табличный ответ',
              );
            }

            if (cardSent) {
              await replyWithHiddenDlc(steam, ctx, hiddenDlc, options, appId);
              continue;
            }
          }

          await ctx.replyWithRichMessage(
            { markdown: message },
            {
              reply_parameters: { message_id: ctx.msg.message_id },
              reply_markup: replyMarkup,
            },
          );

          if (cachedDlc) {
            await replyWithDlcTables(
              ctx,
              steam.formatDlcPages(steam.convertEditions(cachedDlc, options)),
            );
          }
        } catch (error) {
          logger.error(
            { err: error, appId },
            'Произошла ошибка при получении данных о стоимости игры',
          );
          await ctx.reply('Произошла ошибка при получении данных о стоимости игры', {
            reply_parameters: { message_id: ctx.msg.message_id },
          });
        }
      }
    } catch (error) {
      logger.error({ err: error }, 'Не удалось получить настройки конвертации Steam');
      await ctx.reply('Произошла ошибка при получении данных о стоимости игры', {
        reply_parameters: { message_id: ctx.msg.message_id },
      });
    }
  });

  bot.callbackQuery(STEAM_DLC_REGEX, async (ctx) => {
    const appId = ctx.match[1];

    if (!appId) {
      await ctx.answerCallbackQuery({ text: 'Ошибка: appId не найден' });
      return;
    }

    try {
      await ctx.answerCallbackQuery({ text: 'Получаю цены DLC...' });

      const reminderRow = ctx.callbackQuery.message?.reply_markup?.inline_keyboard.find((row) =>
        rowHasCallbackData(row, `steam_reminder:${appId}`),
      );
      const progressKeyboard = [
        ...(reminderRow ? [reminderRow] : []),
        [{ text: 'Обрабатываю цены DLC...', callback_data: `steam_dlc:${appId}` }],
      ];
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: progressKeyboard } });

      const callbackMessage = ctx.callbackQuery.message;
      const chatId = callbackMessage?.chat?.id ?? ctx.chat?.id ?? 0;
      const messageId = callbackMessage?.message_id;
      const snapshot = messageId ? messageCache.get(chatId, messageId) : null;
      const { cc, options } = snapshot ?? (await getConversionContext(ctx));
      const steam = ctx.services.steam;

      const info = await steam.getGameInfo(appId, cc);

      const message = ctx.callbackQuery.message;
      const isPhotoMessage = Boolean(message?.photo?.length);
      const finalKeyboard = buildGameKeyboard(ctx.services.steam, appId, info, {
        includeDlc: false,
      }) ?? { inline_keyboard: [] };

      const updateMainMessage = async () => {
        if (isPhotoMessage) {
          await ctx.editMessageReplyMarkup({ reply_markup: finalKeyboard });
          return;
        }

        const mainMessage = steam.formatGameMessage(
          steam.convertEditions(info.editions, options),
          steam.convertEditions(info.subscriptions, options),
          info.headerImage,
          info.gameName,
          info.hasRussianText,
          info.releaseDate,
          info.isComingSoon,
          info.isGameFree,
        );
        const bundles = await steam.getBundlesInfo(appId, info.gameName, cc);
        const bundlesSection =
          bundles.length > 0
            ? steam.formatBundlesTable(steam.convertEditions(bundles, options))
            : '';
        const note = conversionNote(steam, info.currency, options);
        await ctx.editMessageText(
          { markdown: mainMessage + bundlesSection + note },
          { reply_markup: finalKeyboard },
        );
      };

      if (info.dlcIds.length === 0) {
        await updateMainMessage();
        return;
      }

      const dlcs = await steam.getDlcInfo(
        info.dlcIds,
        info.gameName,
        async (current, total) => {
          await ctx.editMessageReplyMarkup({
            reply_markup: {
              inline_keyboard: [
                ...(reminderRow ? [reminderRow] : []),
                [
                  {
                    text: `Обрабатываю цены DLC... (${current}/${total})`,
                    callback_data: `steam_dlc:${appId}`,
                  },
                ],
              ],
            },
          });
        },
        cc,
      );

      const convertedDlcs = steam.convertEditions(dlcs, options);

      if (isPhotoMessage) {
        let card: SteamCardRenderResult | null = null;
        try {
          const bundles = await steam.getBundlesInfo(appId, info.gameName, cc);
          card = await steamCardService.render({
            info,
            editions: steam.convertEditions(info.editions, options),
            subscriptions: steam.convertEditions(info.subscriptions, options),
            bundles: steam.convertEditions(bundles, options),
            dlc: convertedDlcs,
            options,
          });
        } catch (error) {
          logger.error({ err: error, appId }, 'Не удалось перерисовать карточку с DLC');
        }

        if (card) {
          const fileName = `steam-${appId}.png`;
          let cardDelivered = false;
          let newMessageId: number | undefined;
          try {
            await ctx.editMessageMedia(
              { type: 'photo', media: new InputFile(card.image, fileName) },
              { reply_markup: finalKeyboard },
            );
            cardDelivered = true;
          } catch (error) {
            logger.warn(
              { err: error, appId },
              'Не удалось заменить картинку в сообщении, отправляем карточку новым сообщением',
            );
          }

          if (!cardDelivered) {
            try {
              const sent = await ctx.replyWithPhoto(new InputFile(card.image, fileName), {
                reply_markup: finalKeyboard,
              });
              newMessageId = sent?.message_id;
              cardDelivered = newMessageId !== undefined;
            } catch (error) {
              logger.error(
                { err: error, appId },
                'Telegram не принял карточку с DLC, отдаём DLC отдельно',
              );
            }
          }

          if (cardDelivered) {
            // карточка ушла новым сообщением — запоминаем его настройки для следующих кнопок
            if (newMessageId !== undefined && chatId) {
              messageCache.set(chatId, newMessageId, { appId, cc, options });
            }
            // slice(-0) вернул бы весь список — хвост берём только когда он есть
            await replyWithHiddenDlc(
              steam,
              ctx,
              card.dlcHiddenCount > 0 ? dlcs.slice(-card.dlcHiddenCount) : [],
              options,
              appId,
            );
            return;
          }
        }

        // карточку с DLC доставить не удалось: убираем кнопку прогресса и отдаём DLC таблицей
        try {
          await ctx.editMessageReplyMarkup({ reply_markup: finalKeyboard });
        } catch (error) {
          logger.warn({ err: error, appId }, 'Не удалось убрать кнопку прогресса DLC');
        }
      } else {
        await updateMainMessage();
      }

      await replyWithDlcTables(ctx, steam.formatDlcPages(convertedDlcs));
    } catch (error) {
      logger.error({ err: error, appId }, 'Ошибка при получении DLC через callback');
      const keyboard = ctx.callbackQuery.message?.reply_markup?.inline_keyboard;
      const restoreReminderRow = keyboard?.find((row) =>
        rowHasCallbackData(row, `steam_reminder:${appId}`),
      );
      await ctx.editMessageReplyMarkup({
        reply_markup: {
          inline_keyboard: [
            ...(restoreReminderRow ? [restoreReminderRow] : []),
            [{ text: 'Получить цены DLC', callback_data: `steam_dlc:${appId}` }],
          ],
        },
      });
    }
  });

  bot.callbackQuery(STEAM_REMINDER_REGEX, async (ctx) => {
    const appId = ctx.match[1];

    if (!appId) {
      await ctx.answerCallbackQuery({ text: 'Ошибка: appId не найден' });
      return;
    }

    try {
      const info = await ctx.services.steam.getGameInfo(appId);
      const releaseParts = info.releaseDate
        ? ctx.services.steam.parseReleaseDateParts(info.releaseDate)
        : null;

      if (!info.isComingSoon || !releaseParts) {
        await ctx.answerCallbackQuery({
          text: info.isComingSoon ? 'У игры нет конкретной даты выхода' : 'Игра уже вышла 🎉',
        });

        const keyboard = ctx.callbackQuery.message?.reply_markup?.inline_keyboard;
        if (keyboard) {
          const filtered = keyboard.filter(
            (row) => !rowHasCallbackData(row, `steam_reminder:${appId}`),
          );
          try {
            await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: filtered } });
          } catch (error) {
            logger.warn({ err: error, appId }, 'Не удалось убрать кнопку напоминания');
          }
        }
        return;
      }

      const result = await reminderService.subscribeToSteamRelease(
        ctx.chat?.id ?? ctx.from.id,
        {
          id: ctx.from.id,
          firstName: ctx.from.first_name,
          username: ctx.from.username,
        },
        appId,
        info.gameName,
        releaseParts,
      );

      if (result === 'already') {
        await ctx.answerCallbackQuery({ text: 'Вы уже подписаны на это напоминание' });
        return;
      }

      await ctx.answerCallbackQuery({ text: '✅ Напомню о выходе! 🎮' });
    } catch (error) {
      logger.error({ err: error, appId }, 'Ошибка при подписке на напоминание о выходе игры');
      await ctx.answerCallbackQuery({ text: 'Не удалось создать напоминание' });
    }
  });
};

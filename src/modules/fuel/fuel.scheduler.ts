import type { Agenda } from 'agenda';
import { GrammyError, InputFile, type Bot } from 'grammy';
import type { BotContext } from '../../bot/bot.types';
import { logger } from '../../shared/logger';
import { MSK_TIMEZONE } from '../../shared/utils/timezone.util';
import { sendRichWithFallback } from '../../shared/utils/rich-message.util';
import { formatFuelChanges } from './fuel.formatter';
import type { FuelRepository } from './fuel.repository';
import { buildFuelPrices } from './fuel.service';
import type { FuelSubscribersRepository } from './fuel-subscribers.repository';
import type { FuelCardService } from './fuel-card.service';

const CHECK_JOB = 'fuel_price_check';
/**
 * Цены обновляются дважды в день, поэтому проверка ежечасная: уведомление опоздает
 * максимум на час; :10 — дать сборщику время доделать свой прогон после начала часа
 */
const CHECK_CRON = '10 * * * *';

/**
 * 4xx от Telegram — чат недоступен (бот заблокирован, чат удалён), повторять бессмысленно.
 * «can't parse entities» не считаем отказом чата: это битый HTML нашего сообщения,
 * сбой надо видеть в warn и не терять уведомление
 */
const isRejectedByTelegram = (error: unknown): boolean =>
  error instanceof GrammyError &&
  [400, 403].includes(error.error_code) &&
  !error.description.includes('parse entities');

export class FuelScheduler {
  // проверка не должна идти параллельно самой себе: стартовый прогон может пересечься с Agenda
  private running = false;

  constructor(
    private readonly agenda: Agenda,
    private readonly repository: FuelRepository,
    private readonly subscribers: FuelSubscribersRepository,
    private readonly bot: Bot<BotContext>,
    private readonly cards: Pick<FuelCardService, 'renderChanges'>,
  ) {
    this.agenda.define(CHECK_JOB, async () => {
      try {
        await this.check();
      } catch (error) {
        logger.error({ err: error }, 'Ошибка проверки цен на топливо');
      }
    });
  }

  async init(): Promise<void> {
    await this.agenda.cancel({ name: CHECK_JOB });
    const job = this.agenda.create(CHECK_JOB);
    job.repeatEvery(CHECK_CRON, { timezone: MSK_TIMEZONE });
    await job.save();
    logger.info('Проверка цен на топливо запланирована');
    // бот мог лежать, когда сборщик записал новый снапшот — досылаем сразу, не ждём интервала;
    // без await: рассылка не задерживает старт бота, от пересечения с часовой проверкой страхует running
    void this.check().catch((error: unknown) => {
      logger.error({ err: error }, 'Ошибка стартовой проверки цен на топливо');
    });
  }

  /**
   * Чат получает уведомление о каждом снапшоте, которого ещё не видел. Снапшот без видимых
   * изменений тоже отмечается просмотренным — иначе он «выстрелит» при следующем изменении
   */
  async check(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const latest = await this.repository.getLatest();
      if (!latest) return;
      const pending = (await this.subscribers.getEnabled()).filter(
        (subscriber) => !subscriber.lastSnapshotId?.equals(latest.snapshotId),
      );
      if (pending.length === 0) return;
      const prices = buildFuelPrices(latest, new Map());
      const message = formatFuelChanges(prices);
      let imagePromise: Promise<Buffer | null> | undefined;
      const getImage = (): Promise<Buffer | null> => {
        imagePromise ??= this.cards.renderChanges(prices).catch((error: unknown) => {
          logger.error({ err: error }, 'Не удалось отрендерить изменение цен на топливо');
          return null;
        });
        return imagePromise;
      };

      for (const subscriber of pending) {
        // резерв до отправки: сбой после успешной отправки не продублирует сообщение при ретрае
        await this.subscribers.markSeen(subscriber.chatId, latest.snapshotId);
        if (!message) continue;
        try {
          const image = subscriber.changesDisplayMode === 'image' ? await getImage() : null;
          if (image) {
            await this.bot.api.sendPhoto(
              subscriber.chatId,
              new InputFile(image, `fuel-changes-${latest.snapshotId.toHexString()}.png`),
            );
          } else {
            await sendRichWithFallback(this.bot.api, subscriber.chatId, message);
          }
        } catch (error) {
          if (isRejectedByTelegram(error)) {
            logger.info(
              { err: error, chatId: subscriber.chatId },
              'Чат не принял уведомление о ценах на топливо',
            );
            continue;
          }
          logger.warn(
            { err: error, chatId: subscriber.chatId },
            'Не удалось отправить изменение цен на топливо; повтор в следующей проверке',
          );
          await this.subscribers
            .markSeen(subscriber.chatId, subscriber.lastSnapshotId)
            .catch((releaseError: unknown) => {
              logger.warn(
                { err: releaseError, chatId: subscriber.chatId },
                'Не удалось вернуть снапшот топлива в неполученные; уведомление может быть пропущено',
              );
            });
        }
      }
    } finally {
      this.running = false;
    }
  }
}

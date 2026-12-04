import { Agenda, BackoffContext, Job } from 'agenda';
import { ReminderRepository } from './reminder.repository';
import { CreateReminderDto, ReminderDocument, SteamSubscriber } from './reminder.types';
import { logger } from '../../shared/logger';
import { Bot, GrammyError } from 'grammy';
import { BotContext } from '../../bot/bot.types';
import { TelegramUser } from '../../shared/types/telegram.types';
import { getTzParts, MSK_TIMEZONE, wallClockInstant } from '../../shared/utils/timezone.util';
import {
  buildMainOccurrence,
  buildYearlyMessage,
  getYearlyPhase,
  MainOccurrence,
  parseYearlyDate,
  resolveYearlyDay,
  YearlyPhase,
} from './yearly.util';
import { SteamService } from '../steam/steam.service';
import { ConversionSettingsService } from '../conversion/conversion-settings.service';
import { ObjectId } from 'mongodb';

export class ReminderNotFoundError extends Error {
  constructor() {
    super('Напоминание не найдено');
    this.name = 'ReminderNotFoundError';
  }
}

export class ReminderKindChangeError extends Error {
  constructor() {
    super('Тип напоминания нельзя менять');
    this.name = 'ReminderKindChangeError';
  }
}

type Schedulable = Pick<ReminderDocument, 'frequency' | 'time' | 'specificDays' | 'timezone'>;
type ReminderContent = Pick<ReminderDocument, 'message'> &
  Partial<
    Pick<ReminderDocument, 'kind' | 'personName' | 'birthYear' | 'date' | 'remindDaysBefore'>
  >;
type SteamGameInfo = Awaited<ReturnType<SteamService['getGameInfo']>>;
type SteamReleaseDateParts = { day: number; month: number; year: number };

export type SteamSubscribeResult = 'created' | 'added' | 'already';

const STEAM_RELEASE_TIMEZONE = MSK_TIMEZONE;
const STEAM_RELEASE_HOUR = 12;
// Steam часто разблокирует игры позже полуночи; если в день выхода игра ещё
// не доступна в полдень, повторяем проверку вечером того же дня
const STEAM_RELEASE_RETRY_HOUR = 20;
// сколько дней назад могло пройти событие, чтобы его ещё догоняли после простоя
const CATCH_UP_WINDOW_DAYS = 8;
const DAY_MS = 86_400_000;

function deliveryBackoff({ error, attempt }: BackoffContext): number | null {
  if (
    error &&
    typeof error === 'object' &&
    'error_code' in error &&
    [400, 403].includes(Number(error.error_code))
  ) {
    return null;
  }
  return attempt <= 3 ? 60_000 * 2 ** (attempt - 1) : null;
}

export class ReminderService {
  private readonly JOB_NAME = 'send_telegram_reminder';
  private readonly STEAM_JOB_NAME = 'send_steam_reminder';
  private readonly STEAM_CHECK_JOB_NAME = 'check_steam_releases';
  private readonly STEAM_CHECK_CRON = `0 ${STEAM_RELEASE_HOUR} * * *`;

  constructor(
    private readonly repository: ReminderRepository,
    private readonly agenda: Agenda,
    private readonly bot: Bot<BotContext>,
    private readonly steamService: SteamService,
    private readonly conversionSettingsService: ConversionSettingsService,
  ) {
    this.defineJobs();
    this.defineSteamJobs();
  }

  private defineJobs(): void {
    this.agenda.define(
      this.JOB_NAME,
      async (job: Job) => {
        const { reminderId, chatId } = job.attrs.data as {
          reminderId: string;
          chatId: number;
        };

        const reminder = await this.repository.getById(reminderId);
        if (!reminder) {
          logger.warn({ reminderId }, 'Напоминание не найдено в БД, пропускаем');
          return;
        }
        if (reminder.frequency === 'every_other_day' && !this.isEveryOtherDayDue(reminder)) {
          return;
        }

        // Ежегодное напоминание проверяется каждый день: в день события отправляется
        // основное сообщение, за N дней до него — предуведомление, в остальные дни — ничего
        let body = reminder.message;
        let isMainOccurrence = true;
        if (reminder.frequency === 'yearly') {
          const phase = getYearlyPhase(reminder, reminder.timezone ?? 'UTC', new Date());
          if (!phase || (phase.kind === 'main' && !this.isYearlyMainDue(reminder, phase))) {
            return;
          }
          body = buildYearlyMessage(reminder, phase);
          isMainOccurrence = phase.kind === 'main';
        }

        try {
          await this.sendReminder(reminder, chatId, body);
        } catch (error) {
          logger.error({ err: error, chatId, reminderId }, 'Ошибка при отправке напоминания');
          throw error;
        }

        if (isMainOccurrence) {
          try {
            await this.repository.update(reminderId, { lastFiredAt: new Date() });
          } catch (error) {
            logger.error({ err: error, reminderId }, 'Ошибка при обновлении lastFiredAt');
          }
        }

        if (reminder.frequency === 'once') {
          try {
            await this.repository.delete(reminderId);
            await this.cancelJob(reminderId);
          } catch (error) {
            logger.error(
              { err: error, reminderId },
              'Ошибка при удалении выполненного напоминания',
            );
          }
        }
      },
      { lockLifetime: 60_000, backoff: deliveryBackoff },
    );
  }

  private defineSteamJobs(): void {
    this.agenda.define(
      this.STEAM_JOB_NAME,
      async (job: Job) => {
        const { reminderId, chatId, appId } = job.attrs.data as {
          reminderId: string;
          chatId: number;
          appId: string;
        };

        const reminder = await this.repository.getById(reminderId);
        if (!reminder) {
          logger.warn({ reminderId }, 'Напоминание о выходе игры не найдено в БД, пропускаем');
          return;
        }

        try {
          await this.processSteamRelease(reminder, chatId, appId);
        } catch (error) {
          logger.error(
            { err: error, chatId, reminderId, appId },
            'Ошибка при обработке напоминания о выходе игры',
          );
          throw error;
        }
      },
      { lockLifetime: 60_000, backoff: deliveryBackoff },
    );

    this.agenda.define(
      this.STEAM_CHECK_JOB_NAME,
      async () => {
        try {
          await this.checkSteamReleases();
        } catch (error) {
          logger.error({ err: error }, 'Ошибка ежедневной проверки дат выхода игр');
        }
      },
      { lockLifetime: 300_000 },
    );
  }

  private async processSteamRelease(
    reminder: ReminderDocument,
    chatId: number,
    appId: string,
  ): Promise<void> {
    const reminderId = reminder._id!.toString();
    const gameName = reminder.gameName || 'Игра';
    const subscribers = reminder.subscribers ?? [];

    let info: SteamGameInfo | null = null;
    try {
      const settings = await this.conversionSettingsService.getSettings(chatId);
      info = await this.steamService.getGameInfo(appId, settings.steam.region);
    } catch (error) {
      logger.warn(
        { err: error, appId, reminderId },
        'Не удалось получить свежие данные Steam при срабатывании напоминания',
      );
    }

    const newParts =
      info && info.releaseDate ? this.steamService.parseReleaseDateParts(info.releaseDate) : null;
    const today = this.getTodayParts();

    if (info && info.isComingSoon && newParts && this.isDateAfter(newParts, today)) {
      const runAt = this.steamReleaseRunAt(newParts);
      await this.sendRichWithFallback(
        chatId,
        this.buildSteamDelayMessage(gameName, appId, subscribers, newParts),
      );
      await this.sendSteamGameInfo(chatId, info);
      await this.rescheduleSteamReminder(reminderId, chatId, appId, runAt, {
        gameName: info.gameName,
      });
      return;
    }

    if (
      info &&
      info.isComingSoon &&
      newParts &&
      this.isSameDate(newParts, today) &&
      this.getNowHourMsk() < STEAM_RELEASE_RETRY_HOUR
    ) {
      const runAt = wallClockInstant(
        today.day,
        today.month,
        today.year,
        STEAM_RELEASE_RETRY_HOUR,
        STEAM_RELEASE_TIMEZONE,
      );
      await this.rescheduleSteamReminder(reminderId, chatId, appId, runAt);
      return;
    }

    if (info && info.isComingSoon && !newParts) {
      await this.sendRichWithFallback(
        chatId,
        this.buildSteamNoDateMessage(gameName, appId, subscribers),
      );
      await this.sendSteamGameInfo(chatId, info);
      await this.deleteSteamReminder(reminderId);
      return;
    }

    await this.sendRichWithFallback(
      chatId,
      this.buildSteamReleaseMessage(gameName, appId, subscribers),
    );
    if (info) {
      await this.sendSteamGameInfo(chatId, info);
    }
    await this.deleteSteamReminder(reminderId);
  }

  private async checkSteamReleases(): Promise<void> {
    const reminders = await this.repository.getAllSteamReleaseReminders();
    if (reminders.length === 0) return;

    logger.info({ total: reminders.length }, 'Ежедневная проверка дат выхода игр');

    for (const reminder of reminders) {
      const reminderId = reminder._id!.toString();
      const appId = reminder.steamAppId;
      if (!appId) continue;

      try {
        if (this.isScheduledToday(reminder.time)) continue;

        const settings = await this.conversionSettingsService.getSettings(reminder.chatId);
        const info = await this.steamService.getGameInfo(appId, settings.steam.region);

        if (!info.isComingSoon) {
          await this.sendRichWithFallback(
            reminder.chatId,
            this.buildSteamReleaseMessage(
              info.gameName || reminder.gameName || 'Игра',
              appId,
              reminder.subscribers ?? [],
              true,
            ),
          );
          await this.sendSteamGameInfo(reminder.chatId, info);
          await this.deleteSteamReminder(reminderId);
          continue;
        }

        const newParts = info.releaseDate
          ? this.steamService.parseReleaseDateParts(info.releaseDate)
          : null;
        if (!newParts) continue;

        const scheduledParts = this.scheduledReleaseParts(reminder.time);
        if (!scheduledParts || this.isSameDate(newParts, scheduledParts)) continue;

        if (!this.isDateAfter(newParts, this.getTodayParts())) continue;

        const runAt = this.steamReleaseRunAt(newParts);
        await this.sendRichWithFallback(
          reminder.chatId,
          this.buildSteamDelayMessage(
            info.gameName || reminder.gameName || 'Игра',
            appId,
            reminder.subscribers ?? [],
            newParts,
          ),
        );
        await this.sendSteamGameInfo(reminder.chatId, info);
        await this.rescheduleSteamReminder(reminderId, reminder.chatId, appId, runAt, {
          gameName: info.gameName,
        });
      } catch (error) {
        logger.error({ err: error, reminderId, appId }, 'Ошибка проверки даты выхода игры');
      }
    }
  }

  public async scheduleSteamCheckJob(): Promise<void> {
    await this.agenda.cancel({ name: this.STEAM_CHECK_JOB_NAME });
    const job = this.agenda.create(this.STEAM_CHECK_JOB_NAME);
    job.repeatEvery(this.STEAM_CHECK_CRON, { timezone: STEAM_RELEASE_TIMEZONE });
    await job.save();
    logger.info('Ежедневная проверка дат выхода игр запланирована');
  }

  public async subscribeToSteamRelease(
    chatId: number,
    subscriber: SteamSubscriber,
    appId: string,
    gameName: string,
    releaseParts: SteamReleaseDateParts,
  ): Promise<SteamSubscribeResult> {
    const existing = await this.repository.findSteamReleaseReminder(chatId, appId);
    if (existing) {
      const alreadySubscribed = (existing.subscribers ?? []).some((s) => s.id === subscriber.id);
      if (alreadySubscribed) return 'already';

      await this.repository.addSubscriber(existing._id!.toString(), subscriber);
      return 'added';
    }

    const runAt = this.steamReleaseRunAt(releaseParts);
    const reminderDoc = await this.repository.create({
      chatId,
      kind: 'steam_release',
      message: `🎮 Выход игры: ${gameName}`,
      frequency: 'once',
      time: runAt.toISOString(),
      timezone: STEAM_RELEASE_TIMEZONE,
      silent: true,
      steamAppId: appId,
      gameName,
      subscribers: [subscriber],
      createdAt: new Date(),
      createdBy: subscriber.id,
      creatorFirstName: subscriber.firstName,
      creatorUsername: subscriber.username,
    });

    const reminderId = reminderDoc._id!.toString();

    try {
      await this.scheduleSteamJob(reminderId, chatId, appId, runAt);
    } catch (error) {
      logger.error(
        { err: error, chatId, appId },
        'Не удалось запланировать напоминание о выходе игры',
      );
      await this.repository.delete(reminderId);
      throw new Error('Ошибка планирования напоминания');
    }

    return 'created';
  }

  private async scheduleSteamJob(
    reminderId: string,
    chatId: number,
    appId: string,
    runAt: Date,
  ): Promise<void> {
    const job = this.agenda.create(this.STEAM_JOB_NAME, { reminderId, chatId, appId });
    job.unique({ 'data.reminderId': reminderId });
    job.schedule(runAt);
    await job.save();
  }

  private async rescheduleSteamReminder(
    reminderId: string,
    chatId: number,
    appId: string,
    runAt: Date,
    extraUpdate: Partial<ReminderDocument> = {},
  ): Promise<void> {
    await this.repository.update(reminderId, { time: runAt.toISOString(), ...extraUpdate });
    await this.cancelJob(reminderId);
    await this.scheduleSteamJob(reminderId, chatId, appId, runAt);
  }

  private async deleteSteamReminder(reminderId: string): Promise<void> {
    try {
      await this.repository.delete(reminderId);
      await this.cancelJob(reminderId);
    } catch (error) {
      logger.error({ err: error, reminderId }, 'Ошибка при удалении напоминания о выходе игры');
    }
  }

  private async sendSteamGameInfo(chatId: number, info: SteamGameInfo): Promise<void> {
    const settings = await this.conversionSettingsService.getSettings(chatId);
    const options = {
      path: settings.steam.path,
      targetCurrency: settings.steam.targetCurrency,
      ratesSource: settings.steam.ratesSource,
      extraPercent: settings.steam.extraPercent,
    };
    // подпись пути — только когда есть что конвертировать
    const note =
      info.currency.toUpperCase() === settings.steam.targetCurrency.toUpperCase()
        ? ''
        : '\n\n' + this.steamService.conversionNote(options);
    const message =
      this.steamService.formatGameMessage(
        this.steamService.convertEditions(info.editions, options),
        this.steamService.convertEditions(info.subscriptions, options),
        info.headerImage,
        info.gameName,
        info.hasRussianLanguage,
        info.releaseDate,
        info.isComingSoon,
        info.isGameFree,
      ) + note;
    if (!message.trim()) return;
    await this.sendRichWithFallback(chatId, message);
  }

  private buildSteamReleaseMessage(
    gameName: string,
    appId: string,
    subscribers: SteamSubscriber[],
    early = false,
  ): string {
    const heading =
      this.escapeMarkdownText(gameName) + (early ? ' вышла раньше срока!' : ' вышла!');
    const mentions = this.mentionsMarkdown(subscribers);
    const line = mentions
      ? `${mentions}, игра, которую вы отслеживали, уже доступна.`
      : 'Игра, которую вы отслеживали, уже доступна.';

    return [
      `## ${heading}`,
      '',
      line,
      '',
      `[Открыть в Steam](https://store.steampowered.com/app/${appId})`,
    ].join('\n');
  }

  private buildSteamDelayMessage(
    gameName: string,
    appId: string,
    subscribers: SteamSubscriber[],
    newParts: SteamReleaseDateParts,
  ): string {
    const mentions = this.mentionsMarkdown(subscribers);
    const line = `${mentions ? `${mentions}, ` : ''}игра выйдет ${this.formatPartsDateRu(newParts)}. Напомню снова в день выхода.`;

    return [
      `## Дата выхода ${this.escapeMarkdownText(gameName)} перенесена`,
      '',
      line,
      '',
      `[Открыть в Steam](https://store.steampowered.com/app/${appId})`,
    ].join('\n');
  }

  private buildSteamNoDateMessage(
    gameName: string,
    appId: string,
    subscribers: SteamSubscriber[],
  ): string {
    const mentions = this.mentionsMarkdown(subscribers);
    const line = `${mentions ? `${mentions}, ` : ''}точную дату выхода Steam больше не показывает. Проверить актуальную информацию можно на странице игры.`;

    return [
      `## Дата выхода ${this.escapeMarkdownText(gameName)} пока неизвестна`,
      '',
      line,
      '',
      `[Открыть в Steam](https://store.steampowered.com/app/${appId})`,
    ].join('\n');
  }

  private mentionsMarkdown(subscribers: SteamSubscriber[]): string {
    return subscribers
      .map((s) => `[${this.escapeMarkdownText(s.firstName || 'Игрок')}](tg://user?id=${s.id})`)
      .join(', ');
  }

  private escapeMarkdownText(text: string): string {
    return text.replace(/([_*[\]()`~#>\\])/g, '\\$1');
  }

  private formatPartsDateRu(parts: SteamReleaseDateParts): string {
    return new Date(parts.year, parts.month - 1, parts.day).toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  private steamReleaseRunAt(parts: SteamReleaseDateParts): Date {
    const runAt = wallClockInstant(
      parts.day,
      parts.month,
      parts.year,
      STEAM_RELEASE_HOUR,
      STEAM_RELEASE_TIMEZONE,
    );
    if (runAt.getTime() <= Date.now()) {
      return new Date(Date.now() + 60_000);
    }
    return runAt;
  }

  private getTodayParts(): SteamReleaseDateParts {
    const parts = getTzParts(new Date(), STEAM_RELEASE_TIMEZONE);
    return { day: parts.d, month: parts.m, year: parts.y };
  }

  private getNowHourMsk(): number {
    return getTzParts(new Date(), STEAM_RELEASE_TIMEZONE).h;
  }

  private scheduledReleaseParts(time: string): SteamReleaseDateParts | null {
    const instant = new Date(time);
    if (Number.isNaN(instant.getTime())) return null;
    const parts = getTzParts(instant, STEAM_RELEASE_TIMEZONE);
    return { day: parts.d, month: parts.m, year: parts.y };
  }

  private isScheduledToday(time: string): boolean {
    const parts = this.scheduledReleaseParts(time);
    if (!parts) return false;
    return this.isSameDate(parts, this.getTodayParts());
  }

  private isSameDate(a: SteamReleaseDateParts, b: SteamReleaseDateParts): boolean {
    return a.day === b.day && a.month === b.month && a.year === b.year;
  }

  private isDateAfter(a: SteamReleaseDateParts, b: SteamReleaseDateParts): boolean {
    if (a.year !== b.year) return a.year > b.year;
    if (a.month !== b.month) return a.month > b.month;
    return a.day > b.day;
  }

  private buildPlainText(reminder: ReminderDocument, body: string): string {
    if (reminder.silent) return body;
    const mention = reminder.creatorUsername
      ? `@${reminder.creatorUsername}`
      : reminder.creatorFirstName;
    return `${mention},\n\n${body}`;
  }

  private async sendReminder(
    reminder: ReminderDocument,
    chatId: number,
    body: string = reminder.message,
  ): Promise<void> {
    await this.sendRichWithFallback(chatId, this.buildPlainText(reminder, body));
  }

  /** Основное сообщение ежегодного напоминания ещё не отправлялось в год этого события */
  private isYearlyMainDue(reminder: ReminderDocument, phase: YearlyPhase): boolean {
    if (!reminder.lastFiredAt) return true;
    const occurrenceStart = wallClockInstant(
      phase.day,
      phase.month,
      phase.year,
      0,
      reminder.timezone ?? 'UTC',
    );
    return reminder.lastFiredAt < occurrenceStart;
  }

  private async sendRichWithFallback(chatId: number, text: string): Promise<void> {
    try {
      await this.bot.api.sendRichMessage(chatId, { markdown: text });
      return;
    } catch (error) {
      if (!(error instanceof GrammyError && error.error_code === 400)) {
        throw error;
      }
      logger.warn({ err: error, chatId }, 'Rich-отправка не удалась (400), fallback на plain text');
    }

    await this.bot.api.sendMessage(chatId, text);
  }

  private cancelJob(reminderId: string): Promise<number> {
    return this.agenda.cancel({ data: { reminderId } });
  }

  private async scheduleJob(reminderId: string, chatId: number, doc: Schedulable): Promise<void> {
    const timezone = doc.timezone ?? 'UTC';
    const job = this.agenda.create(this.JOB_NAME, { reminderId, chatId });
    job.unique({ 'data.reminderId': reminderId });

    if (doc.frequency === 'once') {
      const runAt = new Date(doc.time);
      this.assertValidDate(runAt, doc.time);
      job.schedule(runAt);
    } else if (doc.frequency === 'every_other_day') {
      const { hours, minutes } = this.resolveClockTime(doc.time, timezone);
      job.repeatEvery(`${minutes} ${hours} * * *`, { timezone });
    } else if (doc.frequency === 'yearly') {
      // ежегодность, предуведомления и 29 февраля решает обработчик — джоб срабатывает ежедневно
      const { hours, minutes } = this.resolveClockTime(doc.time, timezone);
      job.repeatEvery(`${minutes} ${hours} * * *`, { timezone });
    } else {
      const { hours, minutes } = this.resolveClockTime(doc.time, timezone);
      let cronExpression = `${minutes} ${hours} * * *`;
      if (doc.frequency === 'specific_days' && doc.specificDays && doc.specificDays.length > 0) {
        cronExpression = `${minutes} ${hours} * * ${doc.specificDays.join(',')}`;
      }
      job.repeatEvery(cronExpression, { timezone });
    }

    await job.save();
  }

  private assertValidDate(date: Date, raw: string): void {
    if (Number.isNaN(date.getTime())) {
      throw new Error(`Невалидное значение времени напоминания: ${raw}`);
    }
  }

  private resolveClockTime(
    time: string,
    timezone: string,
  ): {
    hours: number;
    minutes: number;
  } {
    const legacy = /^(\d{1,2}):(\d{2})$/.exec(time);
    if (legacy) {
      return { hours: Number(legacy[1]) % 24, minutes: Number(legacy[2]) };
    }

    const instant = new Date(time);
    if (Number.isNaN(instant.getTime())) {
      throw new Error(`Невалидное значение времени напоминания: ${time}`);
    }
    return this.instantToClockTime(instant, timezone);
  }

  private isEveryOtherDayDue(reminder: ReminderDocument): boolean {
    const timezone = reminder.timezone ?? 'UTC';
    const daysSinceCreation =
      this.localDayNumber(new Date(), timezone) - this.localDayNumber(reminder.createdAt, timezone);
    return daysSinceCreation >= 0 && daysSinceCreation % 2 === 0;
  }

  private localDayNumber(instant: Date, timezone: string): number {
    const parts = getTzParts(instant, timezone);
    return Math.floor(Date.UTC(parts.y, parts.m - 1, parts.d) / 86_400_000);
  }

  private instantToClockTime(
    instant: Date,
    timezone: string,
  ): {
    hours: number;
    minutes: number;
  } {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    });
    const parts = formatter.formatToParts(instant);
    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    return { hours: hour % 24, minutes: minute };
  }

  /** Поля, зависящие от типа напоминания; у дня рождения заголовком служит имя */
  private buildContentFields(dto: CreateReminderDto): ReminderContent {
    const isBirthday = dto.kind === 'birthday';
    const personName = dto.personName ?? '';
    return {
      message: isBirthday ? personName : (dto.message ?? ''),
      ...(isBirthday ? { kind: 'birthday' as const, personName } : {}),
      ...(isBirthday && dto.birthYear !== undefined ? { birthYear: dto.birthYear } : {}),
      ...(dto.date !== undefined ? { date: dto.date } : {}),
      ...(dto.remindDaysBefore?.length ? { remindDaysBefore: dto.remindDaysBefore } : {}),
    };
  }

  public async createReminder(
    chatId: number,
    creator: TelegramUser,
    dto: CreateReminderDto,
  ): Promise<void> {
    const reminderDoc = await this.repository.create({
      chatId,
      ...this.buildContentFields(dto),
      frequency: dto.frequency,
      time: dto.time,
      specificDays: dto.specificDays,
      timezone: dto.timezone,
      silent: dto.silent,
      createdAt: new Date(),
      createdBy: creator.id,
      creatorFirstName: creator.first_name,
      creatorUsername: creator.username,
    });

    const reminderId = reminderDoc._id!.toString();

    try {
      await this.scheduleJob(reminderId, chatId, dto);
    } catch (error) {
      logger.error({ err: error, chatId }, 'Не удалось запланировать задачу в Agenda');
      await this.repository.delete(reminderId);
      throw new Error('Ошибка планирования напоминания');
    }
  }

  private async findOwnedReminder(reminderId: string, chatId: number): Promise<ReminderDocument> {
    if (!ObjectId.isValid(reminderId)) throw new ReminderNotFoundError();
    const reminder = await this.repository.getById(reminderId);
    if (!reminder || reminder.chatId !== chatId) throw new ReminderNotFoundError();
    return reminder;
  }

  public async updateReminder(
    reminderId: string,
    chatId: number,
    dto: CreateReminderDto,
  ): Promise<void> {
    const oldReminder = await this.findOwnedReminder(reminderId, chatId);

    if (oldReminder.kind === 'steam_release') {
      throw new Error('Напоминания о выходе игры нельзя редактировать');
    }
    if ((oldReminder.kind === 'birthday' ? 'birthday' : 'regular') !== dto.kind) {
      throw new ReminderKindChangeError();
    }

    const updatedFields: Partial<ReminderDocument> = {
      ...this.buildContentFields(dto),
      frequency: dto.frequency,
      time: dto.time,
      specificDays: dto.specificDays,
      timezone: dto.timezone,
      silent: dto.silent,
    };
    // сброшенные необязательные поля (например, сняли тумблер возраста) убираем из документа;
    // пустой массив интервалов тоже считается сбросом
    const unsetFields: Array<
      'date' | 'personName' | 'birthYear' | 'remindDaysBefore' | 'lastFiredAt'
    > = (['date', 'personName', 'birthYear', 'remindDaysBefore'] as const).filter((field) =>
      field === 'remindDaysBefore' ? !dto.remindDaysBefore?.length : dto[field] === undefined,
    );
    // при смене периодичности прошлая отправка больше ничего не значит: иначе гейт
    // ежегодного «сегодня уже отправлено» может съесть первое событие
    if (dto.frequency !== oldReminder.frequency) {
      unsetFields.push('lastFiredAt');
    }

    try {
      await this.cancelJob(reminderId);
    } catch (error) {
      logger.error({ err: error, reminderId }, 'Не удалось отменить старый джоб при обновлении');
    }

    try {
      await this.scheduleJob(reminderId, chatId, dto);
    } catch (error) {
      logger.error({ err: error, reminderId }, 'Не удалось перепланировать расписание напоминания');
      throw new Error('Не удалось перепланировать расписание напоминания');
    }

    await this.repository.update(reminderId, updatedFields, chatId, unsetFields);
  }

  public async getActiveReminders(chatId: number): Promise<ReminderDocument[]> {
    return this.repository.getActiveByChat(chatId);
  }

  public async deleteReminder(reminderId: string, chatId: number): Promise<void> {
    await this.findOwnedReminder(reminderId, chatId);
    await this.cancelJob(reminderId);
    await this.repository.delete(reminderId, chatId);
  }

  public async reconcileJobs(): Promise<void> {
    const reminders = await this.repository.getAll();
    const agendaJobs = await this.repository.getAgendaJobs();

    const reminderIds = new Set(reminders.map((reminder) => reminder._id!.toString()));
    const jobsByReminderId = new Map(agendaJobs.map((job) => [job.reminderId, job]));

    let created = 0;
    let repaired = 0;

    for (const reminder of reminders) {
      const reminderId = reminder._id!.toString();
      const existing = jobsByReminderId.get(reminderId);

      const needsRepair =
        !existing ||
        existing.name !== this.getJobNameForReminder(reminder) ||
        existing.nextRunAt === null ||
        (reminder.frequency === 'every_other_day' && existing.repeatInterval === '2 days');

      if (!needsRepair) continue;

      if (existing) {
        try {
          await this.cancelJob(reminderId);
        } catch (error) {
          logger.error({ err: error, reminderId }, 'Не удалось удалить «мёртвый» джоб');
        }
      }

      try {
        await this.scheduleJobForReminder(reminder);
        if (existing) {
          repaired++;
        } else {
          created++;
        }
      } catch (error) {
        logger.error({ err: error, reminderId }, 'Не удалось запланировать напоминание при сверке');
      }
    }

    for (const { reminderId } of agendaJobs) {
      if (!reminderIds.has(reminderId)) {
        try {
          await this.cancelJob(reminderId);
        } catch (error) {
          logger.error({ err: error, reminderId }, 'Не удалось удалить orphan-джоб');
        }
      }
    }

    logger.info(
      { total: reminders.length, created, repaired },
      'Расписания напоминаний сверены с Agenda',
    );
  }

  private getJobNameForReminder(reminder: ReminderDocument): string {
    return reminder.kind === 'steam_release' ? this.STEAM_JOB_NAME : this.JOB_NAME;
  }

  private async scheduleJobForReminder(reminder: ReminderDocument): Promise<void> {
    const reminderId = reminder._id!.toString();

    if (reminder.kind === 'steam_release') {
      if (!reminder.steamAppId) {
        logger.warn({ reminderId }, 'У напоминания о выходе игры нет steamAppId, пропускаем');
        return;
      }
      const runAt = new Date(reminder.time);
      this.assertValidDate(runAt, reminder.time);
      await this.scheduleSteamJob(reminderId, reminder.chatId, reminder.steamAppId, runAt);
      return;
    }

    await this.scheduleJob(reminderId, reminder.chatId, reminder);
  }

  public async catchUpMissed(): Promise<void> {
    const reminders = await this.repository.getAll();

    for (const reminder of reminders) {
      if (reminder.frequency === 'once') continue;
      if (!reminder.lastFiredAt) continue;

      try {
        const missed = this.computeMissedOccurrence(reminder);
        if (!missed) continue;
        const lastExpected = missed.instant;

        if (reminder.lastFiredAt.getTime() < lastExpected.getTime()) {
          logger.info(
            { reminderId: reminder._id, lastExpected },
            'Догоняющая отправка пропущенного напоминания',
          );
          try {
            await this.sendReminder(reminder, reminder.chatId, missed.body);
            await this.repository.update(reminder._id!.toString(), {
              lastFiredAt: new Date(),
            });
          } catch (error) {
            logger.error(
              { err: error, reminderId: reminder._id },
              'Ошибка догоняющей отправки напоминания',
            );
          }
        }
      } catch (error) {
        logger.error({ err: error, reminderId: reminder._id }, 'Ошибка расчёта catch-up');
      }
    }
  }

  /** Последнее событие, время которого уже наступило, и текст для него */
  private computeMissedOccurrence(
    reminder: ReminderDocument,
  ): { instant: Date; body: string } | null {
    if (reminder.frequency === 'yearly') {
      const now = new Date();
      const occurrence = this.lastYearlyOccurrence(reminder, now);
      if (!occurrence) return null;
      // событие могло быть не сегодня — тогда поздравление уходит с датой, а не с «Сегодня»
      const timezone = reminder.timezone ?? 'UTC';
      const isOverdue =
        this.localDayNumber(occurrence.instant, timezone) < this.localDayNumber(now, timezone);
      return {
        instant: occurrence.instant,
        body: buildYearlyMessage(reminder, occurrence.phase, isOverdue),
      };
    }

    const instant = this.computeLastExpectedOccurrence(reminder);
    return instant ? { instant, body: reminder.message } : null;
  }

  /** Последнее основное событие ежегодного напоминания: в этом году или в прошлом */
  private lastYearlyOccurrence(
    reminder: ReminderDocument,
    now: Date,
  ): { instant: Date; phase: MainOccurrence } | null {
    const timezone = reminder.timezone ?? 'UTC';
    const parsed = parseYearlyDate(reminder.date);
    if (!parsed) return null;

    const { hours, minutes } = this.resolveClockTime(reminder.time, timezone);
    const currentYear = getTzParts(now, timezone).y;

    for (const year of [currentYear, currentYear - 1]) {
      const day = resolveYearlyDay(parsed.month, parsed.day, year);
      const instant =
        wallClockInstant(day, parsed.month, year, hours, timezone).getTime() + minutes * 60_000;
      if (instant > now.getTime()) continue;
      // вне окна догоняющей отправки событие считается безвозвратно пропущенным
      if (instant < now.getTime() - CATCH_UP_WINDOW_DAYS * DAY_MS) return null;
      return {
        instant: new Date(instant),
        phase: buildMainOccurrence(reminder, year, parsed.month, day),
      };
    }

    return null;
  }

  private computeLastExpectedOccurrence(reminder: ReminderDocument): Date | null {
    const timezone = reminder.timezone ?? 'UTC';
    const now = new Date();
    const { hours, minutes } = this.resolveClockTime(reminder.time, timezone);
    const allowedDays =
      reminder.frequency === 'specific_days' && reminder.specificDays?.length
        ? new Set(reminder.specificDays)
        : new Set([0, 1, 2, 3, 4, 5, 6]);
    const anchorDay = this.localDayNumber(reminder.createdAt, timezone);
    const nowParts = getTzParts(now, timezone);

    for (let back = 0; back < CATCH_UP_WINDOW_DAYS; back++) {
      const dayInstant = new Date(
        Date.UTC(nowParts.y, nowParts.m - 1, nowParts.d) - back * 86_400_000,
      );
      if (!allowedDays.has(dayInstant.getUTCDay())) continue;

      const candidateDay = Math.floor(dayInstant.getTime() / 86_400_000);
      if (
        reminder.frequency === 'every_other_day' &&
        (candidateDay < anchorDay || (candidateDay - anchorDay) % 2 !== 0)
      ) {
        continue;
      }

      const candidate = wallClockInstant(
        dayInstant.getUTCDate(),
        dayInstant.getUTCMonth() + 1,
        dayInstant.getUTCFullYear(),
        hours,
        timezone,
      ).getTime();
      const candidateMs = candidate + minutes * 60_000;
      if (candidateMs > now.getTime()) continue;
      return new Date(candidateMs);
    }

    return null;
  }
}

import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { isRealDateString } from '../../shared/utils/timezone.util';

export const FrequencyType = z.enum([
  'once',
  'daily',
  'every_other_day',
  'specific_days',
  'yearly',
]);
export type FrequencyType = z.infer<typeof FrequencyType>;

/** Тип, который может задать клиент; steam_release создаёт только сам бот */
export const ReminderKindSchema = z.enum(['regular', 'birthday']);

/** На сколько дней до события приходят предуведомления у ежегодных напоминаний */
export const YEARLY_ADVANCE_OFFSETS: readonly number[] = [1, 3, 7];

export const createReminderSchema = z
  .object({
    time: z.string(),
    frequency: FrequencyType,
    specificDays: z.array(z.number().int().min(0).max(6)).optional(),
    // обязательно для всех типов, кроме дня рождения (там текст собирается из personName)
    message: z.string().max(1000).optional(),
    kind: ReminderKindSchema.default('regular'),
    // 'YYYY-MM-DD'; для ежегодных важны только день и месяц
    date: z.string().optional(),
    personName: z.string().trim().min(1).max(64).optional(),
    birthYear: z.number().int().min(1900).optional(),
    remindDaysBefore: z.array(z.number().int()).max(YEARLY_ADVANCE_OFFSETS.length).optional(),
    timezone: z
      .string()
      .refine((tz) => {
        try {
          Intl.DateTimeFormat(undefined, { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Invalid IANA timezone')
      .default('UTC'),
    silent: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (
      data.frequency === 'specific_days' &&
      (!data.specificDays || data.specificDays.length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'specificDays must be a non-empty array for specific_days frequency',
        path: ['specificDays'],
      });
    }

    if (data.frequency === 'once') {
      const runAt = new Date(data.time);
      if (Number.isNaN(runAt.getTime())) {
        ctx.addIssue({
          code: 'custom',
          message: 'time must be a valid ISO datetime for once frequency',
          path: ['time'],
        });
      } else if (runAt.getTime() <= Date.now()) {
        ctx.addIssue({
          code: 'custom',
          message: 'time for a one-time reminder must be in the future',
          path: ['time'],
        });
      }
    } else if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(data.time)) {
      ctx.addIssue({
        code: 'custom',
        message: 'time must be in HH:MM format for recurring reminders',
        path: ['time'],
      });
    }

    if (data.kind !== 'birthday' && !data.message) {
      ctx.addIssue({
        code: 'custom',
        message: 'message must be a non-empty string for regular reminders',
        path: ['message'],
      });
    }

    if (data.frequency === 'yearly') {
      if (!data.date) {
        ctx.addIssue({
          code: 'custom',
          message: 'date must be a YYYY-MM-DD string for yearly frequency',
          path: ['date'],
        });
      } else if (!isRealDateString(data.date)) {
        ctx.addIssue({
          code: 'custom',
          message: 'date must be a real calendar date',
          path: ['date'],
        });
      }
    } else if (data.date !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'date is only allowed for yearly frequency',
        path: ['date'],
      });
    }

    if (data.remindDaysBefore && data.remindDaysBefore.length > 0) {
      if (data.frequency !== 'yearly') {
        ctx.addIssue({
          code: 'custom',
          message: 'remindDaysBefore is only allowed for yearly frequency',
          path: ['remindDaysBefore'],
        });
      }
      const isKnownOffset = data.remindDaysBefore.every((days) =>
        YEARLY_ADVANCE_OFFSETS.includes(days),
      );
      if (!isKnownOffset || new Set(data.remindDaysBefore).size !== data.remindDaysBefore.length) {
        ctx.addIssue({
          code: 'custom',
          message: 'remindDaysBefore must contain unique values from [1, 3, 7]',
          path: ['remindDaysBefore'],
        });
      }
    }

    if (data.kind === 'birthday') {
      if (data.frequency !== 'yearly') {
        ctx.addIssue({
          code: 'custom',
          message: 'birthday reminders must be yearly',
          path: ['frequency'],
        });
      }
      if (!data.personName) {
        ctx.addIssue({
          code: 'custom',
          message: 'personName is required for birthday reminders',
          path: ['personName'],
        });
      }
    } else if (data.personName !== undefined || data.birthYear !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'personName and birthYear are only allowed for birthday reminders',
        path: [data.personName !== undefined ? 'personName' : 'birthYear'],
      });
    }

    if (data.birthYear !== undefined && data.birthYear > new Date().getUTCFullYear()) {
      ctx.addIssue({
        code: 'custom',
        message: 'birthYear must not be in the future',
        path: ['birthYear'],
      });
    }
  });

export type CreateReminderDto = z.infer<typeof createReminderSchema>;

export type ReminderKind = 'regular' | 'steam_release' | 'birthday';

export interface SteamSubscriber {
  id: number;
  firstName: string;
  username?: string;
}

export interface ReminderDocument {
  _id?: ObjectId;
  chatId: number;
  message: string;
  frequency: FrequencyType;
  time: string;
  specificDays?: number[];
  agendaJobId?: string;
  timezone?: string;
  silent?: boolean;
  kind?: ReminderKind;
  date?: string;
  personName?: string;
  birthYear?: number;
  remindDaysBefore?: number[];
  steamAppId?: string;
  gameName?: string;
  subscribers?: SteamSubscriber[];
  createdAt: Date;
  createdBy: number;
  creatorFirstName: string;
  creatorUsername?: string;
  lastFiredAt?: Date;
}

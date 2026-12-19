import type { BotCommand } from 'grammy/types';

/** Меню команд бота — Telegram показывает его при вводе «/»; регистрируется при старте */
export const BOT_COMMANDS: BotCommand[] = [
  { command: 'start', description: 'Начать работу с ботом' },
  { command: 'help', description: 'Чем я могу помочь' },
  { command: 'app', description: 'Открыть Mini App' },
  { command: 'plates', description: 'Номера машин: номер или имя владельца' },
  { command: 'fuel', description: 'Цены на топливо' },
];

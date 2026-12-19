import { GrammyError, type Api } from 'grammy';
import type { ReplyParameters } from '@grammyjs/types';

export interface RichMessageParts {
  richHtml: string;
  fallbackHtml: string[];
}

/**
 * Rich-сообщение; если чат или клиент его не принимает (группы, старые клиенты) —
 * те же данные обычными HTML-сообщениями
 */
export async function sendRichWithFallback(
  api: Pick<Api, 'sendRichMessage' | 'sendMessage'>,
  chatId: number,
  message: RichMessageParts,
  other: { reply_parameters?: ReplyParameters } = {},
): Promise<void> {
  try {
    await api.sendRichMessage(chatId, { html: message.richHtml }, other);
    return;
  } catch (error) {
    if (!(error instanceof GrammyError && error.error_code === 400)) throw error;
  }
  for (const part of message.fallbackHtml) {
    await api.sendMessage(chatId, part, { parse_mode: 'HTML', ...other });
  }
}

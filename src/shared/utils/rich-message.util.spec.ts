import { describe, expect, it, vi } from 'vitest';
import { GrammyError } from 'grammy';
import { sendRichWithFallback, type RichMessageParts } from './rich-message.util';

const telegramError = (status: number, description = 'error') =>
  new GrammyError('error', { ok: false, error_code: status, description }, 'sendRichMessage', {});

const message: RichMessageParts = {
  richHtml: '<h1>Заголовок</h1>',
  fallbackHtml: ['<b>1</b>', '<b>2</b>'],
};

describe('sendRichWithFallback', () => {
  it('при 400 отправляет все HTML-части с reply-параметрами', async () => {
    const api = {
      sendRichMessage: vi.fn().mockRejectedValue(telegramError(400)),
      sendMessage: vi.fn().mockResolvedValue({}),
    };
    await sendRichWithFallback(api, 123, message, {
      reply_parameters: { message_id: 42 },
    });
    expect(api.sendMessage).toHaveBeenCalledTimes(2);
    expect(api.sendMessage).toHaveBeenCalledWith(123, '<b>1</b>', {
      parse_mode: 'HTML',
      reply_parameters: { message_id: 42 },
    });
  });

  it('rich-сообщение уходит без fallback', async () => {
    const api = {
      sendRichMessage: vi.fn().mockResolvedValue({}),
      sendMessage: vi.fn(),
    };
    await sendRichWithFallback(api, 123, message);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it.each([403, 500])('не делает fallback при Telegram %i', async (status) => {
    const api = {
      sendRichMessage: vi.fn().mockRejectedValue(telegramError(status)),
      sendMessage: vi.fn(),
    };
    await expect(sendRichWithFallback(api, 123, message)).rejects.toMatchObject({
      error_code: status,
    });
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});

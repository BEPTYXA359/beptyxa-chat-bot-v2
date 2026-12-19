import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { logger } from '../../../shared/logger';
import type { FuelService } from '../../../modules/fuel/fuel.service';
import { updateFuelSettingsSchema } from '../../../modules/fuel/fuel.types';
import { getTargetChatId } from '../utils/request.util';

export interface FuelRoutesOptions {
  fuelService: FuelService;
}

export const fuelRoutes: FastifyPluginAsync<FuelRoutesOptions> = async (fastify, options) => {
  const { fuelService } = options;

  fastify.get('/prices', async (_request, reply) => {
    try {
      const prices = await fuelService.getPrices();
      if (!prices) return reply.status(404).send({ error: 'Цены на топливо ещё не собраны' });
      return reply.send(prices);
    } catch (error) {
      logger.error({ err: error }, 'Ошибка получения цен на топливо');
      return reply.status(500).send({ error: 'Не удалось получить цены на топливо' });
    }
  });

  fastify.get('/settings/:chatId', async (request, reply) => {
    const chatId = getTargetChatId(request);
    try {
      return reply.send(await fuelService.getSettings(chatId));
    } catch (error) {
      logger.error({ err: error, chatId }, 'Ошибка получения настроек уведомлений о топливе');
      return reply.status(500).send({ error: 'Не удалось получить настройки' });
    }
  });

  fastify.put('/settings/:chatId', async (request, reply) => {
    const chatId = getTargetChatId(request);
    const validation = updateFuelSettingsSchema.safeParse(request.body);
    if (!validation.success) {
      return reply.status(400).send({
        error: 'Неверный формат данных',
        details: z.treeifyError(validation.error),
      });
    }

    try {
      return reply.send(await fuelService.updateSettings(chatId, validation.data));
    } catch (error) {
      logger.error({ err: error, chatId }, 'Ошибка обновления настроек уведомлений о топливе');
      return reply.status(500).send({ error: 'Не удалось обновить настройки' });
    }
  });
};

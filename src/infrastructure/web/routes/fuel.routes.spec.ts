import { afterEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { telegramAuthHook } from '../middlewares/telegram-auth.middleware';
import { createChatAuthorizationHook } from '../middlewares/chat-authorization.middleware';
import { fuelRoutes } from './fuel.routes';
import { buildFuelPrices } from '../../../modules/fuel/fuel.service';
import { change, snapshot } from '../../../modules/fuel/fuel.fixtures';

const configMock = vi.hoisted(() => ({ BOT_TOKEN: 'test-bot-token', NODE_ENV: 'production' }));
vi.mock('../../../shared/config', () => ({ config: configMock }));
vi.mock('../../../shared/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

function createInitData(): string {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: 111, first_name: 'Test' }),
  });
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(configMock.BOT_TOKEN).digest();
  params.set('hash', crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex'));
  return params.toString();
}

const apps: FastifyInstance[] = [];
const prices = () =>
  buildFuelPrices(
    snapshot({
      hasChanges: true,
      changes: [change({ fuelKey: '92_ecto', delta: 0.5, label: 'АИ-92 ЭКТО' })],
    }),
    new Map(),
  );

const createApp = async (membership: 'member' | 'not_member' = 'member', result?: unknown) => {
  const service = {
    getPrices: vi.fn().mockResolvedValue(result === undefined ? prices() : result),
    getSettings: vi.fn().mockResolvedValue({
      enabled: false,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'table',
    }),
    updateSettings: vi.fn().mockResolvedValue({
      enabled: true,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'image',
    }),
  };
  const chatService = { checkUserIsMember: vi.fn().mockResolvedValue(membership) };
  const app = Fastify({ logger: false });
  app.addHook('preValidation', telegramAuthHook);
  app.addHook('preHandler', createChatAuthorizationHook(chatService as never));
  await app.register(fuelRoutes, { prefix: '/api/fuel', fuelService: service as never });
  apps.push(app);
  return { app, service, chatService };
};

const request = (url: string, method: 'GET' | 'PUT' = 'GET', payload?: unknown) => ({
  method,
  url,
  headers: { authorization: `Bearer ${createInitData()}` },
  ...(payload === undefined ? {} : { payload }),
});

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe('Fuel API', () => {
  it('отдаёт актуальные цены', async () => {
    const { app, service } = await createApp();
    const response = await app.inject(request('/api/fuel/prices?chatId=111'));
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.networks).toHaveLength(3);
    expect(body.networks[0].fuels[0].label).toContain('ЭКТО');
    expect(body.networks[0].fuels.map((fuel: { fuelKey: string }) => fuel.fuelKey)).not.toContain(
      '92_euro',
    );
    expect(service.getPrices).toHaveBeenCalled();
  });

  it('возвращает 404, пока парсер не собрал цены', async () => {
    const { app } = await createApp('member', null);
    expect((await app.inject(request('/api/fuel/prices'))).statusCode).toBe(404);
  });

  it('читает и переключает подписку на уведомления', async () => {
    const { app, service } = await createApp();
    const get = await app.inject(request('/api/fuel/settings/111'));
    expect(get.statusCode).toBe(200);
    expect(get.json()).toEqual({
      enabled: false,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'table',
    });
    const put = await app.inject(request('/api/fuel/settings/111', 'PUT', { enabled: true }));
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({
      enabled: true,
      pricesDisplayMode: 'table',
      changesDisplayMode: 'image',
    });
    expect(service.updateSettings).toHaveBeenCalledWith(111, { enabled: true });
  });

  it.each([{ pricesDisplayMode: 'image' }, { changesDisplayMode: 'image' }])(
    'независимо сохраняет формат %j',
    async (patch) => {
      const { app, service } = await createApp();

      const response = await app.inject(request('/api/fuel/settings/111', 'PUT', patch));

      expect(response.statusCode).toBe(200);
      expect(service.updateSettings).toHaveBeenCalledWith(111, patch);
    },
  );

  it.each([
    { enabled: 'да' },
    { pricesDisplayMode: 'картинка' },
    { changesDisplayMode: 'картинка' },
    {},
    { unknownField: true },
  ])('возвращает 400 для некорректного body %j', async (patch) => {
    const { app, service } = await createApp();
    const response = await app.inject(request('/api/fuel/settings/111', 'PUT', patch));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toHaveProperty('details');
    expect(service.updateSettings).not.toHaveBeenCalled();
  });

  it.each([222, -100])('запрещает чужой chatId %i', async (chatId) => {
    const { app, service } = await createApp('not_member');
    const response = await app.inject(request(`/api/fuel/settings/${chatId}`));
    expect(response.statusCode).toBe(403);
    expect(service.getSettings).not.toHaveBeenCalled();
  });
});

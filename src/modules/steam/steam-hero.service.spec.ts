import { afterEach, describe, expect, it, vi } from 'vitest';
import { SteamHeroService } from './steam-hero.service';

const APP_ASSETS_URL = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/227300';
const HEADER_URL = `${APP_ASSETS_URL}/9a81dc3126c56637297b654f9dcac057cfd79b77/header.jpg?t=1796640432`;
const HERO_URL = `${APP_ASSETS_URL}/library_hero.jpg`;
const LOGO_URL = `${APP_ASSETS_URL}/logo.png`;

const image = (body: string, contentType = 'image/jpeg') =>
  new Response(Buffer.from(body), { status: 200, headers: { 'content-type': contentType } });

/** Ответы по адресам; адреса, которых нет в таблице, дают 404 */
const stubFetch = (responses: Record<string, () => Response>) => {
  const fetchMock = vi.fn((input: string | URL | Request) => {
    const url = String(input);
    const respond = responses[url];
    return Promise.resolve(respond ? respond() : new Response(null, { status: 404 }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const fullLibrary = {
  [HERO_URL]: () => image('hero'),
  [LOGO_URL]: () => image('logo', 'image/png'),
  [HEADER_URL]: () => image('header'),
};

const requestedUrls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.map(([input]) => String(input));

describe('SteamHeroService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('берёт фон и логотип из библиотеки Steam, выводя их адреса из header_image', async () => {
    const fetchMock = stubFetch(fullLibrary);

    const hero = await new SteamHeroService().get(HEADER_URL);

    expect(hero).toEqual({
      background: { data: Buffer.from('hero'), mimeType: 'image/jpeg' },
      logo: { data: Buffer.from('logo'), mimeType: 'image/png' },
    });
    expect(requestedUrls(fetchMock)).toEqual([HERO_URL, LOGO_URL]);
  });

  it('берёт адреса из каталога без хэша, когда header_image лежит без хэш-папки', async () => {
    const plainHeaderUrl = `${APP_ASSETS_URL}/header.jpg`;
    const fetchMock = stubFetch({ ...fullLibrary, [plainHeaderUrl]: () => image('header') });

    const hero = await new SteamHeroService().get(plainHeaderUrl);

    expect(requestedUrls(fetchMock)).toEqual([HERO_URL, LOGO_URL]);
    expect(hero).toEqual(expect.objectContaining({ background: expect.anything() }));
  });

  it.each([
    ['фона', HERO_URL],
    ['логотипа', LOGO_URL],
  ])('откатывается на header, если в библиотеке нет %s', async (_missing, missingUrl) => {
    const responses: Record<string, () => Response> = { ...fullLibrary };
    delete responses[missingUrl];
    const fetchMock = stubFetch(responses);

    const hero = await new SteamHeroService().get(HEADER_URL);

    expect(hero).toEqual({ data: Buffer.from('header'), mimeType: 'image/jpeg' });
    expect(requestedUrls(fetchMock)).toContain(HEADER_URL);
  });

  it('откатывается на header, если логотип — не картинка поддерживаемого типа', async () => {
    stubFetch({
      ...fullLibrary,
      [LOGO_URL]: () => image('GIF89a', 'image/gif'),
    });

    const hero = await new SteamHeroService().get(HEADER_URL);

    expect(hero).toEqual({ data: Buffer.from('header'), mimeType: 'image/jpeg' });
  });

  it('использует header как есть, если его адрес непривычного вида', async () => {
    const oddUrl = 'https://example.com/capsule/227300.jpg';
    const fetchMock = stubFetch({ [oddUrl]: () => image('odd') });

    const hero = await new SteamHeroService().get(oddUrl);

    expect(hero).toEqual({ data: Buffer.from('odd'), mimeType: 'image/jpeg' });
    expect(requestedUrls(fetchMock)).toEqual([oddUrl]);
  });

  it('не ходит в сеть повторно: выбранная обложка кэшируется по адресу header', async () => {
    const fetchMock = stubFetch(fullLibrary);
    const service = new SteamHeroService();

    const first = await service.get(HEADER_URL);
    const second = await service.get(HEADER_URL);

    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('без обложки не ходит в сеть', async () => {
    const fetchMock = stubFetch(fullLibrary);

    await expect(new SteamHeroService().get(null)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('неудачу помнит и не ждёт таймаут на каждой карточке той же игры', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch({});
    const service = new SteamHeroService();

    await expect(service.get(HEADER_URL)).resolves.toBeUndefined();
    await expect(service.get(HEADER_URL)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    vi.advanceTimersByTime(5 * 60 * 1000);
    await expect(service.get(HEADER_URL)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it('считает неудачей не-картинку и обложку больше 5 MiB', async () => {
    stubFetch({
      [HEADER_URL]: () => image('<html>blocked</html>', 'text/html'),
    });
    await expect(new SteamHeroService().get(HEADER_URL)).resolves.toBeUndefined();

    stubFetch({
      [HEADER_URL]: () =>
        new Response(Buffer.from('x'), {
          status: 200,
          headers: { 'content-type': 'image/jpeg', 'content-length': String(6 * 1024 * 1024) },
        }),
    });
    await expect(new SteamHeroService().get(HEADER_URL)).resolves.toBeUndefined();
  });
});

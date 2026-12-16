import type { ZodType } from 'zod';
import packageInfo from '../../../package.json';

// Jolpica за Cloudflare блокирует дефолтные UA (node, python-requests) и требует представляться
// именем приложения и версией: https://github.com/jolpica/jolpica-f1/discussions/386
// Браузерным UA маскироваться нельзя: TLS-отпечаток Node — не браузерный, и Cloudflare
// отвечает челленджем (403, cf-mitigated: challenge) на каждый запрос
const F1_USER_AGENT = `${packageInfo.name}/${packageInfo.version}`;

interface F1HttpClientOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  minIntervalMs?: number;
  timeoutMs?: number;
}

/** Запрос к Jolpica не удался целиком — HTTP-статус или сбой сети; не ошибка данных сессии */
export class F1UpstreamError extends Error {}

export class F1HttpError extends F1UpstreamError {
  constructor(
    public readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status}: ${url}`);
    this.name = 'F1HttpError';
  }
}

export class F1NetworkError extends F1UpstreamError {
  constructor(url: string, options?: ErrorOptions) {
    super(`Сеть недоступна: ${url}`, options);
    this.name = 'F1NetworkError';
  }
}

export class F1HttpClient {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;
  private readonly minIntervalMs: number;
  private readonly timeoutMs: number;
  private lastRequestAt = Number.NEGATIVE_INFINITY;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: F1HttpClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.sleep =
      options.sleep ??
      ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)));
    this.minIntervalMs = options.minIntervalMs ?? 300;
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  request<T>(url: string, schema: ZodType<T>): Promise<T> {
    const result = this.queue.then(() => this.performRequest(url, schema));
    this.queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async performRequest<T>(url: string, schema: ZodType<T>): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const elapsed = this.now() - this.lastRequestAt;
      if (elapsed < this.minIntervalMs) await this.sleep(this.minIntervalMs - elapsed);
      this.lastRequestAt = this.now();

      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          headers: { Accept: 'application/json', 'User-Agent': F1_USER_AGENT },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (error) {
        throw new F1NetworkError(url, { cause: error });
      }

      if (response.status === 429 && attempt === 0) {
        const retryAfter = Number(response.headers.get('Retry-After'));
        await this.sleep(
          Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : 15_000,
        );
        continue;
      }
      if (!response.ok) throw new F1HttpError(response.status, url);
      return schema.parse(await response.json());
    }

    throw new F1HttpError(429, url);
  }
}

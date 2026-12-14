import { describe, expect, it } from 'vitest';
import { SerialQueue } from './serial-queue.util';

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

/** Даём очереди промисов полностью разгрузиться */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('SerialQueue', () => {
  it('запускает задачи по очереди: каждая ждёт окончания предыдущей', async () => {
    const queue = new SerialQueue();
    const order: string[] = [];
    const first = deferred<string>();
    const second = deferred<string>();
    const third = deferred<number>();

    const results = Promise.all([
      queue.run(async () => {
        order.push('first:start');
        const value = await first.promise;
        order.push('first:end');
        return value;
      }),
      queue.run(async () => {
        order.push('second:start');
        const value = await second.promise;
        order.push('second:end');
        return value;
      }),
      queue.run(async () => {
        order.push('third:start');
        return (await third.promise) * 2;
      }),
    ]);

    await flush();
    expect(order).toEqual(['first:start']);

    // вторая задача не стартует, пока первая не закончилась, даже когда её результат готов
    second.resolve('b');
    await flush();
    expect(order).toEqual(['first:start']);

    first.resolve('a');
    await flush();
    expect(order).toEqual([
      'first:start',
      'first:end',
      'second:start',
      'second:end',
      'third:start',
    ]);

    third.resolve(21);
    await expect(results).resolves.toEqual(['a', 'b', 42]);
  });

  it('ошибка задачи уходит её вызывающему и не блокирует очередь', async () => {
    const queue = new SerialQueue();

    const failed = queue.run(async () => {
      throw new Error('boom');
    });
    const thrownSynchronously = queue.run((): Promise<never> => {
      throw new Error('sync boom');
    });
    const afterFailures = queue.run(async () => 'ok');

    await expect(failed).rejects.toThrow('boom');
    await expect(thrownSynchronously).rejects.toThrow('sync boom');
    await expect(afterFailures).resolves.toBe('ok');
  });
});

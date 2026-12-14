/** Прогоняет асинхронные задачи строго по очереди: каждая ждёт окончания предыдущей */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  public run<TValue>(task: () => Promise<TValue>): Promise<TValue> {
    const result = this.tail.then(task);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

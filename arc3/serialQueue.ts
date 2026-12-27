export function createSerialQueue(concurrency = 1) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new TypeError("concurrency must be a positive integer");
  const waiting: (() => void)[] = [];
  let active = 0;

  function release() {
    // Transfer the slot directly so a newcomer cannot overtake the oldest waiter.
    const next = waiting.shift();
    if (next) next();
    else active--;
  }

  return function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const slot = new Promise<void>((resolve) => {
      if (active < concurrency) {
        active++;
        resolve();
      } else waiting.push(resolve);
    });
    const result = slot.then(work);
    result.then(release, release);
    return result;
  };
}

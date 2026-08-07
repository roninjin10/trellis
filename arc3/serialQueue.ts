export function createSerialQueue(concurrency = 1) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new TypeError("concurrency must be a positive integer");
  const tails = Array.from({ length: concurrency }, () => Promise.resolve());
  let cursor = 0;
  return function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const lane = cursor++ % tails.length;
    const result = tails[lane].then(work);
    tails[lane] = result.then(() => undefined, () => undefined);
    return result;
  };
}

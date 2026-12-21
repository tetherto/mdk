/**
 * Time buckets of a history chart: a series is read in buckets of a fixed
 * length, aligned to the epoch, so the client can name the buckets a window
 * covers without asking. A chart draws the buckets with no data as empty time,
 * and its axis then spans the whole window.
 */

/**
 * How many aligned buckets of `bucketMs` the range from `start` to `end`
 * touches, both ends included (ms epoch).
 *
 * @example
 * ```ts
 * bucketCount(60_000, 30_000, 150_000) // 3: the buckets starting at 0, 60 000 and 120 000
 * ```
 *
 * @category utils
 */
export const bucketCount = (bucketMs: number, start: number, end: number): number =>
  Math.floor(end / bucketMs) - Math.floor(start / bucketMs) + 1

/**
 * The start of every aligned bucket of `bucketMs` from `start` to `end`, both
 * ends included (ms epoch), oldest first.
 *
 * @example
 * ```ts
 * bucketStarts(60_000, 30_000, 150_000) // [0, 60_000, 120_000]
 * ```
 *
 * @category utils
 */
export const bucketStarts = (bucketMs: number, start: number, end: number): number[] => {
  const first = Math.floor(start / bucketMs)
  return Array.from({ length: bucketCount(bucketMs, start, end) }, (_, i) => (first + i) * bucketMs)
}

/**
 * The starts of the last `count` aligned buckets of `bucketMs`, ending with
 * the one that holds `now`, oldest first.
 *
 * @example
 * ```ts
 * recentBucketStarts(60_000, 3, 150_000) // [0, 60_000, 120_000]
 * ```
 *
 * @category utils
 */
export const recentBucketStarts = (bucketMs: number, count: number, now: number): number[] => {
  const last = Math.floor(now / bucketMs) * bucketMs
  return Array.from({ length: count }, (_, i) => last - (count - 1 - i) * bucketMs)
}

import { describe, expect, it } from 'vitest'

import { bucketCount, bucketStarts, recentBucketStarts } from '../time-bucket-utils'

const MINUTE = 60_000

describe('bucketCount', () => {
  it('counts the aligned buckets a range touches, both ends included', () => {
    expect(bucketCount(MINUTE, 30_000, 150_000)).toBe(3)
  })

  it('is one when the range sits inside a single bucket', () => {
    expect(bucketCount(MINUTE, 61_000, 119_000)).toBe(1)
  })

  it('counts the bucket an aligned end opens', () => {
    expect(bucketCount(MINUTE, 0, 2 * MINUTE)).toBe(3)
  })
})

describe('bucketStarts', () => {
  it('lists the start of every bucket the range touches, oldest first', () => {
    expect(bucketStarts(MINUTE, 30_000, 150_000)).toEqual([0, MINUTE, 2 * MINUTE])
  })

  it('has as many starts as bucketCount says', () => {
    const start = 1_700_000_123_456
    const end = start + 37 * MINUTE
    expect(bucketStarts(5 * MINUTE, start, end)).toHaveLength(bucketCount(5 * MINUTE, start, end))
  })
})

describe('recentBucketStarts', () => {
  it('lists the last buckets, ending with the one that holds now', () => {
    expect(recentBucketStarts(MINUTE, 3, 150_000)).toEqual([0, MINUTE, 2 * MINUTE])
  })

  it('ends on now itself when now is aligned', () => {
    expect(recentBucketStarts(MINUTE, 2, 5 * MINUTE)).toEqual([4 * MINUTE, 5 * MINUTE])
  })

  it('is empty for a count of zero', () => {
    expect(recentBucketStarts(MINUTE, 0, 150_000)).toEqual([])
  })
})

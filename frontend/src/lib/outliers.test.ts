import { describe, expect, it } from 'vitest'
import {
  formatInches,
  formatScore,
  rankOutliers,
  searchKey,
} from './outliers'
import { makeOutlier } from '../test/fixtures'

describe('rankOutliers', () => {
  it('sorts by supination score descending and assigns ranks', () => {
    const input = [
      makeOutlier('Low', { supinationScore: -1 }),
      makeOutlier('High', { supinationScore: 9 }),
      makeOutlier('Middle', { supinationScore: 4 }),
    ]

    const ranked = rankOutliers(input)

    expect(ranked.map((result) => result.pitcherName)).toEqual([
      'High',
      'Middle',
      'Low',
    ])
    expect(ranked.map((result) => result.rank)).toEqual([1, 2, 3])
    expect(input.map((result) => result.pitcherName)).toEqual([
      'Low',
      'High',
      'Middle',
    ])
  })
})

describe('formatting', () => {
  it('formats scores with two decimals', () => {
    expect(formatScore(12.3456)).toBe('12.35')
    expect(formatScore(0.5)).toBe('0.50')
  })

  it('adds an explicit sign to movement values', () => {
    expect(formatInches(12.34)).toBe('+12.3 in')
    expect(formatInches(-4)).toBe('-4.0 in')
    expect(formatInches(0)).toBe('0.0 in')
  })
})

describe('searchKey', () => {
  it('normalizes case and accents', () => {
    expect(searchKey('Muñoz, Rolddy')).toBe('munoz, rolddy')
  })
})

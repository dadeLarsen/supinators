import type { OutlierResult, RankedOutlier } from '../types'

/** Sorts by supination (cut) score and attaches each pitcher's overall rank. */
export function rankOutliers(results: OutlierResult[]): RankedOutlier[] {
  return [...results]
    .sort(
      (a, b) =>
        b.supinationScore - a.supinationScore ||
        b.deviationScore - a.deviationScore,
    )
    .map((result, index) => ({ ...result, rank: index + 1 }))
}

/** Formats scores the same way the Java UI did: two fixed decimal places. */
export function formatScore(value: number): string {
  return value.toFixed(2)
}

/** Formats a break value with an explicit sign, e.g. "+12.4 in". */
export function formatInches(value: number, digits = 1): string {
  const formatted = value.toFixed(digits)
  return `${value > 0 ? '+' : ''}${formatted} in`
}

/** Case- and accent-insensitive search key ("Muñoz" matches "munoz"). */
export function searchKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

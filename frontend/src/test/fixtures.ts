import type { OutlierResult } from '../types'

export function makeOutlier(
  pitcherName: string,
  overrides: Partial<OutlierResult> = {},
): OutlierResult {
  return {
    pitcherName,
    armSlotCategory: 'Mid Slot',
    actualMovement: { horizBreak: 10, inducedVertBreak: 12 },
    slotAverageMovement: { horizBreak: 6, inducedVertBreak: 15 },
    deviationScore: 5,
    mlAnomalyScore: 0.5,
    ...overrides,
  }
}

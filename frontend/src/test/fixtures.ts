import type { OutlierResult } from '../types'

export function makeOutlier(
  pitcherName: string,
  overrides: Partial<OutlierResult> = {},
): OutlierResult {
  return {
    pitcherName,
    pitchingHand: 'R',
    armSlotCategory: 'Mid Slot',
    actualMovement: { horizBreak: 10, inducedVertBreak: 12 },
    slotAverageMovement: { horizBreak: 6, inducedVertBreak: 15 },
    supinationScore: 1.5,
    deviationScore: 5,
    mlAnomalyScore: 0.5,
    ...overrides,
  }
}

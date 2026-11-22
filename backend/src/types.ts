/**
 * Mirror of the frontend contract in `frontend/src/types.ts`. The API returns
 * `OutlierResult[]` as a top-level JSON array; see `frontend/src/api/outliers.ts`.
 */

/** Throwing hand from Statcast's `p_throws` column. */
export type PitchingHand = 'R' | 'L'

export interface MovementProfile {
  /** Horizontal break in inches. */
  horizBreak: number
  /** Induced vertical break in inches. */
  inducedVertBreak: number
}

export interface OutlierResult {
  pitcherName: string
  /** Throwing hand; peer groups and scores are computed within this group. */
  pitchingHand: PitchingHand
  /** Arm-slot bucket used to build the peer group. */
  armSlotCategory: string
  /** The pitcher's actual average four-seam movement. */
  actualMovement: MovementProfile
  /** Average movement for pitchers in the same arm-slot bucket. */
  slotAverageMovement: MovementProfile
  /**
   * Inches of extra cut versus the same-hand, same-slot peer average:
   * peer-average horizontal break minus this pitcher's horizontal break.
   * Positive means more cut / less arm-side run than peers.
   */
  supinationScore: number
  /** Geometric deviation from the slot average, scaled by the ML score. */
  deviationScore: number
  /** Isolation Forest anomaly score (0–1, higher = more anomalous). */
  mlAnomalyScore: number
}

export interface PitchAggregate {
  pitcherName: string
  pitchingHand: PitchingHand
  pitchCount: number
  horizBreak: number
  inducedVertBreak: number
  armSlot: number
}

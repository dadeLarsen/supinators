/**
 * Shared data contract between the frontend and the future Lambda API.
 * Field names mirror the Java models so the backend can serialize directly.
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
  /** Arm-slot bucket used to build the peer group. Optional for older payloads. */
  armSlotCategory?: string
  /** The pitcher's actual average four-seam movement. */
  actualMovement: MovementProfile
  /** Average movement for pitchers in the same arm-slot bucket. */
  slotAverageMovement: MovementProfile
  /** Inches of extra cut versus same-hand, same-slot peers; higher = more cut. */
  supinationScore: number
  /** Geometric deviation from the slot average, scaled by the ML score. */
  deviationScore: number
  /** Isolation Forest anomaly score (0–1, higher = more anomalous). */
  mlAnomalyScore: number
}

export interface RankedOutlier extends OutlierResult {
  rank: number
}

/**
 * Mirror of the frontend contract in `frontend/src/types.ts`. The API returns
 * `OutlierResult[]` as a top-level JSON array; see `frontend/src/api/outliers.ts`.
 */

export interface MovementProfile {
  /** Horizontal break in inches. */
  horizBreak: number
  /** Induced vertical break in inches. */
  inducedVertBreak: number
}

export interface OutlierResult {
  pitcherName: string
  /** Arm-slot bucket used to build the peer group. */
  armSlotCategory: string
  /** The pitcher's actual average four-seam movement. */
  actualMovement: MovementProfile
  /** Average movement for pitchers in the same arm-slot bucket. */
  slotAverageMovement: MovementProfile
  /** Geometric deviation from the slot average, scaled by the ML score. */
  deviationScore: number
  /** Isolation Forest anomaly score (0–1, higher = more anomalous). */
  mlAnomalyScore: number
}

export interface PitchAggregate {
  pitcherName: string
  pitchCount: number
  horizBreak: number
  inducedVertBreak: number
  armSlot: number
}

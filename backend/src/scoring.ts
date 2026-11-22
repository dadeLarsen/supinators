/**
 * Server-side port of the Java OutlierEngine, matching
 * `frontend/scripts/generate-sample-data.mjs` step for step:
 *
 *   1. Group pitches by pitcher and throwing hand and average horizontal break,
 *      induced vertical break, and arm slot (feet converted to inches).
 *   2. Classify each pitcher into an arm-slot bucket.
 *   3. Compute average movement per (throwing hand, arm slot) bucket, so righties
 *      are only ever compared with righties and lefties with lefties.
 *   4. Fit one Isolation Forest per throwing hand over
 *      [horizontal break, induced vertical break, arm slot].
 *   5. Combine geometric deviation from the slot average with the ML score.
 *   6. Score "cut" as peer-average horizontal break minus actual horizontal
 *      break; positive means closer to 0 (more supination) than peers.
 */
import { indexColumns, parseCsv } from './csv.ts'
import type { OutlierResult, PitchAggregate, PitchingHand } from './types.ts'

const FEET_TO_INCHES = 12
const TREE_COUNT = 100
const SAMPLE_SIZE = 256
const RANDOM_SEED = 42

const REQUIRED_COLUMNS = [
  'player_name',
  'p_throws',
  'api_break_x_arm',
  'api_break_z_induced',
  'arm_angle',
] as const

type TreeNode =
  | { size: number }
  | { feature: number; split: number; left: TreeNode; right: TreeNode }

interface IsolationForest {
  score(point: number[]): number
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

export function classifyArmSlot(avgArmSlot: number): string {
  if (avgArmSlot <= 15) return 'Sidearm'
  if (avgArmSlot <= 25) return '3/4 Slot'
  if (avgArmSlot <= 45) return 'Mid Slot'
  if (avgArmSlot <= 55) return 'High 3/4 Slot'
  return 'Extreme Over-the-Top'
}

/** Accepts Statcast's `R`/`L` plus the spelled-out forms, case-insensitively. */
export function parsePitchingHand(value: string | undefined): PitchingHand | undefined {
  const hand = value?.trim().toUpperCase()
  if (hand === 'R' || hand === 'RIGHT') return 'R'
  if (hand === 'L' || hand === 'LEFT') return 'L'
  return undefined
}

function harmonic(number: number): number {
  let sum = 0
  for (let i = 1; i <= number; i += 1) {
    sum += 1 / i
  }
  return sum
}

function averagePathLength(sampleSize: number): number {
  if (sampleSize <= 1) return 0
  if (sampleSize === 2) return 1
  return 2 * harmonic(sampleSize - 1) - (2 * (sampleSize - 1)) / sampleSize
}

function buildTree(
  points: number[][],
  depth: number,
  maxDepth: number,
  random: () => number,
): TreeNode {
  if (depth >= maxDepth || points.length <= 1) {
    return { size: points.length }
  }

  const featureCount = points[0]?.length ?? 0
  const feature = Math.floor(random() * featureCount)
  let min = Infinity
  let max = -Infinity

  for (const point of points) {
    min = Math.min(min, point[feature])
    max = Math.max(max, point[feature])
  }

  if (min === max) {
    return { size: points.length }
  }

  const split = min + random() * (max - min)
  const left: number[][] = []
  const right: number[][] = []

  for (const point of points) {
    if (point[feature] < split) {
      left.push(point)
    } else {
      right.push(point)
    }
  }

  return {
    feature,
    split,
    left: buildTree(left, depth + 1, maxDepth, random),
    right: buildTree(right, depth + 1, maxDepth, random),
  }
}

function pathLength(point: number[], node: TreeNode): number {
  if ('size' in node) {
    return node.size
  }

  return point[node.feature] < node.split
    ? 1 + pathLength(point, node.left)
    : 1 + pathLength(point, node.right)
}

export function fitIsolationForest(points: number[][]): IsolationForest {
  const random = createRandom(RANDOM_SEED)
  const sampleSize = Math.min(SAMPLE_SIZE, points.length)
  const maxDepth = Math.ceil(Math.log2(Math.max(sampleSize, 2)))
  const trees: TreeNode[] = []

  for (let treeIndex = 0; treeIndex < TREE_COUNT; treeIndex += 1) {
    const sample: number[][] = []
    for (let i = 0; i < sampleSize; i += 1) {
      sample.push(points[Math.floor(random() * points.length)])
    }
    trees.push(buildTree(sample, 0, maxDepth, random))
  }

  return {
    score(point: number[]): number {
      const meanPath =
        trees.reduce((sum, tree) => sum + pathLength(point, tree), 0) /
        trees.length
      const normalizer = averagePathLength(sampleSize)
      if (normalizer === 0) return 0.5
      return 2 ** (-meanPath / normalizer)
    },
  }
}

export function readPitchAggregates(csv: string): PitchAggregate[] {
  const rows = parseCsv(csv)
  const [header, ...records] = rows

  if (header === undefined) {
    throw new Error('Statcast CSV is empty.')
  }

  const index = indexColumns(header)
  for (const column of REQUIRED_COLUMNS) {
    if (index[column] === undefined) {
      throw new Error(`Missing required column: ${column}`)
    }
  }

  const aggregates = new Map<string, {
    pitcherName: string
    pitchCount: number
    pitchingHand: PitchingHand
    horizBreakSum: number
    vertBreakSum: number
    armSlotSum: number
  }>()

  for (const record of records) {
    const name = record[index.player_name]?.trim()
    const hand = parsePitchingHand(record[index.p_throws])
    const rawHorizBreak = record[index.api_break_x_arm]?.trim()
    const rawVertBreak = record[index.api_break_z_induced]?.trim()
    const rawArmSlot = record[index.arm_angle]?.trim()

    // Missing values are skipped rather than coerced to 0 by `Number('')`.
    // An unrecognized p_throws is skipped too: guessing a peer group from arm
    // angle would put sidearm righties in the left-handed bucket.
    if (!name || hand === undefined || !rawHorizBreak || !rawVertBreak || !rawArmSlot) {
      continue
    }

    const horizBreak = Number(rawHorizBreak)
    const vertBreak = Number(rawVertBreak)
    const armSlot = Number(rawArmSlot)

    if (
      !Number.isFinite(horizBreak) ||
      !Number.isFinite(vertBreak) ||
      !Number.isFinite(armSlot)
    ) {
      continue
    }

    // Keep a same-named righty and lefty as separate pitchers.
    const key = `${hand}\u0000${name}`
    const existing = aggregates.get(key)
    if (existing) {
      existing.pitchCount += 1
      existing.horizBreakSum += horizBreak * FEET_TO_INCHES
      existing.vertBreakSum += vertBreak * FEET_TO_INCHES
      existing.armSlotSum += armSlot
    } else {
      aggregates.set(key, {
        pitcherName: name,
        pitchingHand: hand,
        pitchCount: 1,
        horizBreakSum: horizBreak * FEET_TO_INCHES,
        vertBreakSum: vertBreak * FEET_TO_INCHES,
        armSlotSum: armSlot,
      })
    }
  }

  return [...aggregates.values()].map((aggregate) => ({
    pitcherName: aggregate.pitcherName,
    pitchingHand: aggregate.pitchingHand,
    pitchCount: aggregate.pitchCount,
    horizBreak: aggregate.horizBreakSum / aggregate.pitchCount,
    inducedVertBreak: aggregate.vertBreakSum / aggregate.pitchCount,
    armSlot: aggregate.armSlotSum / aggregate.pitchCount,
  }))
}

function round(value: number, places = 4): number {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

export function computeOutliers(csv: string): OutlierResult[] {
  const aggregates = readPitchAggregates(csv)

  if (aggregates.length === 0) {
    throw new Error('Statcast CSV contains no usable pitch rows.')
  }

  const pitchers = aggregates.map((pitcher) => ({
    ...pitcher,
    armSlotCategory: classifyArmSlot(pitcher.armSlot),
  }))

  // Righties and lefties never share a peer group or an anomaly baseline.
  const bucketKey = (hand: PitchingHand, slot: string): string => `${hand}|${slot}`

  const slotBuckets = new Map<string, (PitchAggregate & { armSlotCategory: string })[]>()
  for (const pitcher of pitchers) {
    const key = bucketKey(pitcher.pitchingHand, pitcher.armSlotCategory)
    const bucket = slotBuckets.get(key) ?? []
    bucket.push(pitcher)
    slotBuckets.set(key, bucket)
  }

  const slotAverages = new Map<string, { horizBreak: number; inducedVertBreak: number }>()
  for (const [key, bucket] of slotBuckets) {
    const horizBreak =
      bucket.reduce((sum, pitcher) => sum + pitcher.horizBreak, 0) / bucket.length
    const inducedVertBreak =
      bucket.reduce((sum, pitcher) => sum + pitcher.inducedVertBreak, 0) /
      bucket.length
    slotAverages.set(key, { horizBreak, inducedVertBreak })
  }

  const forests = new Map<PitchingHand, IsolationForest>()
  for (const hand of new Set(pitchers.map((pitcher) => pitcher.pitchingHand))) {
    forests.set(
      hand,
      fitIsolationForest(
        pitchers
          .filter((pitcher) => pitcher.pitchingHand === hand)
          .map((pitcher) => [
            pitcher.horizBreak,
            pitcher.inducedVertBreak,
            pitcher.armSlot,
          ]),
      ),
    )
  }

  return pitchers
    .map((pitcher) => {
      // Every pitcher was bucketed above, so a missing average is a bug.
      const key = bucketKey(pitcher.pitchingHand, pitcher.armSlotCategory)
      const slotAverage = slotAverages.get(key)
      const forest = forests.get(pitcher.pitchingHand)
      if (slotAverage === undefined || forest === undefined) {
        throw new Error(`No peer group for ${pitcher.pitchingHand} ${pitcher.armSlotCategory}`)
      }

      const mlAnomalyScore = forest.score([
        pitcher.horizBreak,
        pitcher.inducedVertBreak,
        pitcher.armSlot,
      ])
      const horizDelta = pitcher.horizBreak - slotAverage.horizBreak
      const vertDelta = pitcher.inducedVertBreak - slotAverage.inducedVertBreak
      const geometricDeviation = Math.hypot(horizDelta, vertDelta)
      // Arm-relative break is positive for both hands, so less arm-side run
      // (a cut fastball) is always a smaller number, regardless of hand.
      const supinationScore = slotAverage.horizBreak - pitcher.horizBreak

      return {
        pitcherName: pitcher.pitcherName,
        pitchingHand: pitcher.pitchingHand,
        armSlotCategory: pitcher.armSlotCategory,
        actualMovement: {
          horizBreak: round(pitcher.horizBreak),
          inducedVertBreak: round(pitcher.inducedVertBreak),
        },
        slotAverageMovement: {
          horizBreak: round(slotAverage.horizBreak),
          inducedVertBreak: round(slotAverage.inducedVertBreak),
        },
        supinationScore: round(supinationScore),
        deviationScore: round(geometricDeviation * (1 + mlAnomalyScore)),
        mlAnomalyScore: round(mlAnomalyScore),
      }
    })
    // Supinators first; deviation breaks ties.
    .sort(
      (a, b) =>
        b.supinationScore - a.supinationScore ||
        b.deviationScore - a.deviationScore,
    )
}

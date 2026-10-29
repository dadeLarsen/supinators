/**
 * Server-side port of the Java OutlierEngine, matching
 * `frontend/scripts/generate-sample-data.mjs` step for step:
 *
 *   1. Group pitches by pitcher and average horizontal break, induced vertical
 *      break, and arm slot (break values converted from feet to inches).
 *   2. Classify each pitcher into an arm-slot bucket.
 *   3. Compute the average movement profile within each bucket.
 *   4. Score each pitcher with an Isolation Forest over
 *      [horizontal break, induced vertical break, arm slot].
 *   5. Combine geometric deviation from the slot average with the ML score.
 */
import { indexColumns, parseCsv } from './csv.ts'
import type { OutlierResult, PitchAggregate } from './types.ts'

const FEET_TO_INCHES = 12
const TREE_COUNT = 100
const SAMPLE_SIZE = 256
const RANDOM_SEED = 42

const REQUIRED_COLUMNS = [
  'player_name',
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
    horizBreakSum: number
    vertBreakSum: number
    armSlotSum: number
  }>()

  for (const record of records) {
    const name = record[index.player_name]?.trim()
    const rawHorizBreak = record[index.api_break_x_arm]?.trim()
    const rawVertBreak = record[index.api_break_z_induced]?.trim()
    const rawArmSlot = record[index.arm_angle]?.trim()

    // Missing values are skipped rather than coerced to 0 by `Number('')`.
    if (
      !name ||
      !rawHorizBreak ||
      !rawVertBreak ||
      !rawArmSlot
    ) {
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

    const existing = aggregates.get(name)
    if (existing) {
      existing.pitchCount += 1
      existing.horizBreakSum += horizBreak * FEET_TO_INCHES
      existing.vertBreakSum += vertBreak * FEET_TO_INCHES
      existing.armSlotSum += armSlot
    } else {
      aggregates.set(name, {
        pitcherName: name,
        pitchCount: 1,
        horizBreakSum: horizBreak * FEET_TO_INCHES,
        vertBreakSum: vertBreak * FEET_TO_INCHES,
        armSlotSum: armSlot,
      })
    }
  }

  return [...aggregates.values()].map((aggregate) => ({
    pitcherName: aggregate.pitcherName,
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

  const slotBuckets = new Map<string, (PitchAggregate & { armSlotCategory: string })[]>()
  for (const pitcher of pitchers) {
    const bucket = slotBuckets.get(pitcher.armSlotCategory) ?? []
    bucket.push(pitcher)
    slotBuckets.set(pitcher.armSlotCategory, bucket)
  }

  const slotAverages = new Map<string, { horizBreak: number; inducedVertBreak: number }>()
  for (const [category, bucket] of slotBuckets) {
    const horizBreak =
      bucket.reduce((sum, pitcher) => sum + pitcher.horizBreak, 0) / bucket.length
    const inducedVertBreak =
      bucket.reduce((sum, pitcher) => sum + pitcher.inducedVertBreak, 0) /
      bucket.length
    slotAverages.set(category, { horizBreak, inducedVertBreak })
  }

  const forest = fitIsolationForest(
    pitchers.map((pitcher) => [
      pitcher.horizBreak,
      pitcher.inducedVertBreak,
      pitcher.armSlot,
    ]),
  )

  return pitchers
    .map((pitcher) => {
      // Every pitcher was bucketed above, so a missing average is a bug.
      const slotAverage = slotAverages.get(pitcher.armSlotCategory)
      if (slotAverage === undefined) {
        throw new Error(`No slot average for ${pitcher.armSlotCategory}`)
      }

      const mlAnomalyScore = forest.score([
        pitcher.horizBreak,
        pitcher.inducedVertBreak,
        pitcher.armSlot,
      ])
      const horizDelta = pitcher.horizBreak - slotAverage.horizBreak
      const vertDelta = pitcher.inducedVertBreak - slotAverage.inducedVertBreak
      const geometricDeviation = Math.hypot(horizDelta, vertDelta)

      return {
        pitcherName: pitcher.pitcherName,
        armSlotCategory: pitcher.armSlotCategory,
        actualMovement: {
          horizBreak: round(pitcher.horizBreak),
          inducedVertBreak: round(pitcher.inducedVertBreak),
        },
        slotAverageMovement: {
          horizBreak: round(slotAverage.horizBreak),
          inducedVertBreak: round(slotAverage.inducedVertBreak),
        },
        deviationScore: round(geometricDeviation * (1 + mlAnomalyScore)),
        mlAnomalyScore: round(mlAnomalyScore),
      }
    })
    .sort((a, b) => b.deviationScore - a.deviationScore)
}

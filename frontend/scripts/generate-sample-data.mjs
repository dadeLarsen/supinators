/**
 * Generates the local demo fixture used by the frontend when no API is configured.
 *
 * It mirrors the Java OutlierEngine:
 *   1. Group pitches by pitcher and throwing hand and average horizontal break,
 *      induced vertical break, and arm slot.
 *   2. Classify each pitcher into an arm-slot bucket.
 *   3. Compute average movement per (throwing hand, arm slot) bucket.
 *   4. Fit one Isolation Forest per throwing hand over
 *      [horizontal break, induced vertical break, arm slot].
 *   5. Combine geometric deviation from the slot average with the ML score.
 *   6. Score cut as peer-average horizontal break minus actual break; positive
 *      means closer to 0 (more supination) than peers.
 *
 * Usage: npm run generate:sample
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const inputPath = resolve(here, '../../sample-data/four-seam-2026.csv')
const outputPath = resolve(here, '../public/data/outliers.json')

const FEET_TO_INCHES = 12
const TREE_COUNT = 100
const SAMPLE_SIZE = 256
const RANDOM_SEED = 42

function createRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]

    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"') {
      inQuotes = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows
}

function classifyArmSlot(avgArmSlot) {
  if (avgArmSlot <= 15) return 'Sidearm'
  if (avgArmSlot <= 25) return '3/4 Slot'
  if (avgArmSlot <= 45) return 'Mid Slot'
  if (avgArmSlot <= 55) return 'High 3/4 Slot'
  return 'Extreme Over-the-Top'
}

function parsePitchingHand(value) {
  const hand = value?.trim().toUpperCase()
  if (hand === 'R' || hand === 'RIGHT') return 'R'
  if (hand === 'L' || hand === 'LEFT') return 'L'
  return undefined
}

function harmonic(number) {
  let sum = 0
  for (let i = 1; i <= number; i += 1) {
    sum += 1 / i
  }
  return sum
}

function averagePathLength(sampleSize) {
  if (sampleSize <= 1) return 0
  if (sampleSize === 2) return 1
  return 2 * harmonic(sampleSize - 1) - (2 * (sampleSize - 1)) / sampleSize
}

function buildTree(points, depth, maxDepth, random) {
  if (depth >= maxDepth || points.length <= 1) {
    return { size: points.length }
  }

  const featureCount = points[0].length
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
  const left = []
  const right = []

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

function pathLength(point, node) {
  if (node.left === undefined) {
    return node.size
  }

  return point[node.feature] < node.split
    ? 1 + pathLength(point, node.left)
    : 1 + pathLength(point, node.right)
}

function fitIsolationForest(points) {
  const random = createRandom(RANDOM_SEED)
  const sampleSize = Math.min(SAMPLE_SIZE, points.length)
  const maxDepth = Math.ceil(Math.log2(Math.max(sampleSize, 2)))
  const trees = []

  for (let treeIndex = 0; treeIndex < TREE_COUNT; treeIndex += 1) {
    const sample = []
    for (let i = 0; i < sampleSize; i += 1) {
      sample.push(points[Math.floor(random() * points.length)])
    }
    trees.push(buildTree(sample, 0, maxDepth, random))
  }

  return {
    score(point) {
      const meanPath =
        trees.reduce((sum, tree) => sum + pathLength(point, tree), 0) /
        trees.length
      const normalizer = averagePathLength(sampleSize)
      if (normalizer === 0) return 0.5
      return 2 ** (-meanPath / normalizer)
    },
  }
}

function readPitchAggregates() {
  const csv = readFileSync(inputPath, 'utf8').replace(/^\uFEFF/, '')
  const rows = parseCsv(csv)
  const [header, ...records] = rows

  const index = Object.fromEntries(header.map((name, i) => [name, i]))
  const required = [
    'player_name',
    'p_throws',
    'api_break_x_arm',
    'api_break_z_induced',
    'arm_angle',
  ]

  for (const column of required) {
    if (index[column] === undefined) {
      throw new Error(`Missing required column: ${column}`)
    }
  }

  const aggregates = new Map()

  for (const record of records) {
    const name = record[index.player_name]?.trim()
    const hand = parsePitchingHand(record[index.p_throws])
    const rawHorizBreak = record[index.api_break_x_arm]?.trim()
    const rawVertBreak = record[index.api_break_z_induced]?.trim()
    const rawArmSlot = record[index.arm_angle]?.trim()

    // Skip blanks so the demo fixture matches the Lambda's validation rules.
    if (!name || !hand || !rawHorizBreak || !rawVertBreak || !rawArmSlot) {
      continue
    }

    const horizBreak = Number(rawHorizBreak)
    const vertBreak = Number(rawVertBreak)
    const armSlot = Number(rawArmSlot)

    if (!Number.isFinite(horizBreak) || !Number.isFinite(vertBreak) || !Number.isFinite(armSlot)) {
      continue
    }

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

function round(value, places = 4) {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

const pitchers = readPitchAggregates()

for (const pitcher of pitchers) {
  pitcher.armSlotCategory = classifyArmSlot(pitcher.armSlot)
}

const bucketKey = (hand, slot) => `${hand}|${slot}`

const slotBuckets = new Map()
for (const pitcher of pitchers) {
  const key = bucketKey(pitcher.pitchingHand, pitcher.armSlotCategory)
  const bucket = slotBuckets.get(key) ?? []
  bucket.push(pitcher)
  slotBuckets.set(key, bucket)
}

const slotAverages = new Map()
for (const [key, bucket] of slotBuckets) {
  const horizBreak =
    bucket.reduce((sum, pitcher) => sum + pitcher.horizBreak, 0) / bucket.length
  const inducedVertBreak =
    bucket.reduce((sum, pitcher) => sum + pitcher.inducedVertBreak, 0) /
    bucket.length
  slotAverages.set(key, { horizBreak, inducedVertBreak })
}

const forests = new Map()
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

const results = pitchers
  .map((pitcher) => {
    const key = bucketKey(pitcher.pitchingHand, pitcher.armSlotCategory)
    const slotAverage = slotAverages.get(key)
    const forest = forests.get(pitcher.pitchingHand)
    const mlAnomalyScore = forest.score([
      pitcher.horizBreak,
      pitcher.inducedVertBreak,
      pitcher.armSlot,
    ])
    const horizDelta = pitcher.horizBreak - slotAverage.horizBreak
    const vertDelta = pitcher.inducedVertBreak - slotAverage.inducedVertBreak
    const geometricDeviation = Math.hypot(horizDelta, vertDelta)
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
  .sort(
    (a, b) =>
      b.supinationScore - a.supinationScore ||
      b.deviationScore - a.deviationScore,
  )

writeFileSync(outputPath, `${JSON.stringify(results, null, 2)}\n`)
console.log(`Wrote ${results.length} pitchers to ${outputPath}`)

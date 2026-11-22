import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { parseCsv } from '../src/csv.ts'
import { classifyArmSlot, computeOutliers } from '../src/scoring.ts'
import { loadOutliers } from '../src/data-source.ts'

const csvUrl = new URL('../../sample-data/four-seam-2026.csv', import.meta.url)
const fixtureUrl = new URL('../../frontend/public/data/outliers.json', import.meta.url)

test('computeOutliers reproduces the demo fixture exactly', async () => {
  const [csv, fixtureJson] = await Promise.all([
    readFile(csvUrl, 'utf8'),
    readFile(fixtureUrl, 'utf8'),
  ])

  const results = computeOutliers(csv)
  const fixture = JSON.parse(fixtureJson) as unknown

  assert.ok(Array.isArray(fixture))
  assert.equal(results.length, fixture.length)
  assert.deepEqual(results, fixture)
})

test('results are ranked by supination score descending', async () => {
  const results = await loadOutliers()

  assert.ok(results.length > 0)
  for (let i = 1; i < results.length; i += 1) {
    assert.ok(results[i - 1].supinationScore >= results[i].supinationScore)
  }
})

test('arm-slot thresholds are inclusive at each boundary', () => {
  assert.equal(classifyArmSlot(15), 'Sidearm')
  assert.equal(classifyArmSlot(15.01), '3/4 Slot')
  assert.equal(classifyArmSlot(25), '3/4 Slot')
  assert.equal(classifyArmSlot(25.01), 'Mid Slot')
  assert.equal(classifyArmSlot(45), 'Mid Slot')
  assert.equal(classifyArmSlot(45.01), 'High 3/4 Slot')
  assert.equal(classifyArmSlot(55), 'High 3/4 Slot')
  assert.equal(classifyArmSlot(55.01), 'Extreme Over-the-Top')
})

test('parseCsv handles BOM, quoted commas, and escaped quotes', () => {
  const rows = parseCsv('\uFEFFplayer_name,note\n"Nance, Tommy","6\'4"" fastball"\n')

  assert.deepEqual(rows, [
    ['player_name', 'note'],
    ['Nance, Tommy', '6\'4" fastball'],
  ])
})

test('computeOutliers rejects a CSV without the required columns', () => {
  assert.throws(
    () => computeOutliers('player_name,velocity\nNance, Tommy,95\n'),
    /Missing required column: p_throws/,
  )
})

test('missing values are dropped instead of being coerced to 0', () => {
  const results = computeOutliers(
    'player_name,p_throws,api_break_x_arm,api_break_z_induced,arm_angle\n' +
      '"Nance, Tommy",R,0.5,1.2,50\n' +
      '"Sale, Chris",X,0.5,1.2,50\n' +
      '"Empty, Pitcher",R,,,40\n',
  )

  assert.equal(results.length, 1)
  assert.equal(results[0].pitcherName, 'Nance, Tommy')
  assert.equal(results[0].pitchingHand, 'R')
})

test('computeOutliers rejects a CSV without usable rows', () => {
  assert.throws(
    () =>
      computeOutliers(
        'player_name,p_throws,api_break_x_arm,api_break_z_induced,arm_angle\n' +
          '"Nance, Tommy",R,,,,\n',
      ),
    /no usable pitch rows/,
  )
})

test('peer averages and anomaly scores are computed within each throwing hand', () => {
  const results = computeOutliers(
    [
      'player_name,p_throws,api_break_x_arm,api_break_z_induced,arm_angle',
      '"Righty One",R,0.2,1.0,40',
      '"Righty Two",R,0.4,1.2,40',
      '"Lefty One",L,0.8,1.6,40',
      '"Lefty Two",L,1.0,1.8,40',
    ].join('\n'),
  )

  assert.equal(results.length, 4)
  assert.deepEqual(
    results.map((result) => result.pitchingHand).sort(),
    ['L', 'L', 'R', 'R'],
  )

  const righty = results.find((result) => result.pitcherName === 'Righty One')
  const lefty = results.find((result) => result.pitcherName === 'Lefty One')

  assert.ok(righty)
  assert.ok(lefty)
  // 12 inches per foot: righties average 0.3 * 12, lefties average 0.9 * 12.
  assert.equal(righty.slotAverageMovement.horizBreak, 3.6)
  assert.equal(lefty.slotAverageMovement.horizBreak, 10.8)
  // Both are 1.2 inches closer to 0 than their own peer average.
  assert.equal(righty.supinationScore, 1.2)
  assert.equal(lefty.supinationScore, 1.2)

  const runHeavy = results.find((result) => result.pitcherName === 'Righty Two')
  assert.ok(runHeavy)
  assert.equal(runHeavy.supinationScore, -1.2)
})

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

test('results are ranked by deviation score descending', async () => {
  const results = await loadOutliers()

  assert.ok(results.length > 0)
  for (let i = 1; i < results.length; i += 1) {
    assert.ok(results[i - 1].deviationScore >= results[i].deviationScore)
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
    /Missing required column: api_break_x_arm/,
  )
})

test('missing values are dropped instead of being coerced to 0', () => {
  const results = computeOutliers(
    'player_name,api_break_x_arm,api_break_z_induced,arm_angle\n' +
      '"Nance, Tommy",0.5,1.2,50\n' +
      '"Empty, Pitcher",,,40\n',
  )

  assert.equal(results.length, 1)
  assert.equal(results[0].pitcherName, 'Nance, Tommy')
})

test('computeOutliers rejects a CSV without usable rows', () => {
  assert.throws(
    () =>
      computeOutliers(
        'player_name,api_break_x_arm,api_break_z_induced,arm_angle\n' +
          '"Nance, Tommy",,,,\n',
      ),
    /no usable pitch rows/,
  )
})

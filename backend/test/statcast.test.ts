import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  fetchStatcastCsv,
  leaderboardUrl,
  type FetchLike,
} from '../src/statcast.ts'

const HEADER =
  '"pitches","player_id","player_name","api_break_x_arm","api_break_z_induced","arm_angle"'

function row(pitches: number, id: string, name: string): string {
  return `"${pitches}","${id}","${name}","1","2","3"`
}

function leaderboard(rows: string[]): string {
  return `\uFEFF${HEADER}\n${rows.join('\n')}\n`
}

test('leaderboardUrl builds the Savant CSV URL for one hand and season', () => {
  const url = new URL(leaderboardUrl('L', '2026'))

  assert.equal(
    `${url.origin}${url.pathname}`,
    'https://baseballsavant.mlb.com/statcast_search/csv',
  )
  assert.equal(url.searchParams.get('all'), 'false')
  assert.equal(url.searchParams.get('hfPT'), 'FF')
  assert.equal(url.searchParams.get('hfSea'), '2026|')
  assert.equal(url.searchParams.get('player_type'), 'pitcher')
  assert.equal(url.searchParams.get('gameType'), 'R')
  assert.equal(url.searchParams.get('pitcher_throws'), 'L')
})

test('fetchStatcastCsv tags handedness and sorts by pitch count', async () => {
  const requested: string[] = []
  const fakeFetch: FetchLike = async (url) => {
    requested.push(url)
    const hand = new URL(url).searchParams.get('pitcher_throws')
    const csv =
      hand === 'R'
        ? leaderboard([row(5, '1', 'Right One'), row(10, '2', 'Right Two')])
        : leaderboard([row(7, '3', 'Left One')])

    return { ok: true, status: 200, text: async () => csv }
  }

  const result = await fetchStatcastCsv('2026', fakeFetch)

  assert.equal(requested.length, 2)
  assert.equal(result.rightCount, 2)
  assert.equal(result.leftCount, 1)
  assert.equal(result.totalCount, 3)
  assert.ok(result.csv.startsWith('\uFEFF'))

  const [header, ...rows] = result.csv.replace(/^\uFEFF/, '').trim().split('\n')
  assert.ok(header?.includes('"p_throws"'))
  assert.deepEqual(
    rows.map((line) => /^"?(\d+)"?/.exec(line)?.[1]),
    ['10', '7', '5'],
  )
  assert.ok(rows[0]?.includes('"R"'))
  assert.ok(rows[1]?.includes('"L"'))
  assert.ok(rows[2]?.includes('"R"'))
})

test('fetchStatcastCsv rejects a non-200 Savant response', async () => {
  const fakeFetch: FetchLike = async (url) => {
    const hand = new URL(url).searchParams.get('pitcher_throws')
    if (hand === 'R') {
      return { ok: false, status: 503, text: async () => '' }
    }
    return { ok: true, status: 200, text: async () => leaderboard([]) }
  }

  await assert.rejects(
    fetchStatcastCsv('2026', fakeFetch),
    /Savant returned 503 for R/,
  )
})

test('fetchStatcastCsv rejects a CSV without the Savant player_name header', async () => {
  const fakeFetch: FetchLike = async () => ({
    ok: true,
    status: 200,
    text: async () => 'not,the,expected,csv\n',
  })

  await assert.rejects(
    fetchStatcastCsv('2026', fakeFetch),
    /Unexpected CSV header/,
  )
})

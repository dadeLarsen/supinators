import type { MovementProfile, OutlierResult } from '../types'

/**
 * When VITE_API_BASE_URL is set the app calls `${base}/outliers` (the future
 * Lambda endpoint). Otherwise it serves the generated demo fixture, which lets
 * the UI run before the backend exists.
 */
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
const SAMPLE_DATA_URL = `${import.meta.env.BASE_URL}data/outliers.json`

export const isUsingSampleData = API_BASE_URL.length === 0

function isMovementProfile(value: unknown): value is MovementProfile {
  if (typeof value !== 'object' || value === null) return false
  const profile = value as Record<string, unknown>
  return (
    typeof profile.horizBreak === 'number' &&
    typeof profile.inducedVertBreak === 'number'
  )
}

function isOutlierResult(value: unknown): value is OutlierResult {
  if (typeof value !== 'object' || value === null) return false
  const result = value as Record<string, unknown>
  return (
    typeof result.pitcherName === 'string' &&
    typeof result.deviationScore === 'number' &&
    typeof result.mlAnomalyScore === 'number' &&
    isMovementProfile(result.actualMovement) &&
    isMovementProfile(result.slotAverageMovement)
  )
}

export async function fetchOutliers(signal?: AbortSignal): Promise<OutlierResult[]> {
  const url = isUsingSampleData ? SAMPLE_DATA_URL : `${API_BASE_URL}/outliers`

  let response: Response
  try {
    response = await fetch(url, { signal, headers: { Accept: 'application/json' } })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error(
      isUsingSampleData
        ? 'The demo dataset could not be loaded.'
        : 'The analytics API could not be reached.',
    )
  }

  if (!response.ok) {
    throw new Error(`The analytics API returned ${response.status} ${response.statusText}.`)
  }

  const payload: unknown = await response
    .json()
    .catch(() => {
      throw new Error('The analytics API returned invalid JSON.')
    })

  if (!Array.isArray(payload)) {
    throw new Error('The analytics API returned an unexpected response.')
  }

  const results = payload.filter(isOutlierResult)
  if (results.length !== payload.length) {
    throw new Error('The analytics API returned malformed pitcher records.')
  }

  return results
}

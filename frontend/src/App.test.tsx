import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { makeOutlier } from './test/fixtures'

function mockFetch(payload: unknown, ok = true, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    status,
    statusText: ok ? 'OK' : 'Server Error',
    json: async () => payload,
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const payload = [
  makeOutlier('Zulu, Zack', {
    deviationScore: 14.236,
    mlAnomalyScore: 0.72,
    armSlotCategory: 'Sidearm',
    actualMovement: { horizBreak: -12.4, inducedVertBreak: 8.1 },
    slotAverageMovement: { horizBreak: -4.2, inducedVertBreak: 15.3 },
  }),
  makeOutlier('Alpha, Amy', { deviationScore: 8.1, mlAnomalyScore: 0.41 }),
]

describe('App', () => {
  it('loads rankings and opens the movement comparison for a pitcher', async () => {
    const fetchMock = mockFetch(payload)
    const user = userEvent.setup()

    render(<App />)

    expect(screen.getByText('Loading pitch data')).toBeInTheDocument()
    expect(
      await screen.findByRole('heading', { name: 'Pitcher Rankings' }),
    ).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await user.click(await screen.findByText('Zulu, Zack'))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAttribute('open')
    expect(
      within(dialog).getByRole('heading', { name: 'Zulu, Zack' }),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('Sidearm')).toBeInTheDocument()
    expect(within(dialog).getByText('14.24')).toBeInTheDocument()
    expect(
      within(dialog).getByText('2026 Movement Profile (Induced Break)'),
    ).toBeInTheDocument()

    await user.click(
      within(dialog).getByRole('button', {
        name: /close pitch movement comparison/i,
      }),
    )
    expect(
      screen.queryByRole('heading', { name: 'Zulu, Zack' }),
    ).not.toBeInTheDocument()
  })

  it('shows the startup error state when the API fails', async () => {
    mockFetch(null, false, 500)

    render(<App />)

    expect(
      await screen.findByText('Unable to load baseball analytics data'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
  })
})

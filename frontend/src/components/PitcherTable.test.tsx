import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PitcherTable } from './PitcherTable'
import { rankOutliers } from '../lib/outliers'
import { makeOutlier } from '../test/fixtures'

const results = rankOutliers([
  makeOutlier('Zulu, Zack', { deviationScore: 9, armSlotCategory: 'Sidearm' }),
  makeOutlier('Alpha, Amy', { deviationScore: 5, armSlotCategory: 'Mid Slot' }),
  makeOutlier('Mike, Moe', {
    deviationScore: 2,
    armSlotCategory: '3/4 Slot',
  }),
])

function renderTable(onSelect = vi.fn()) {
  return {
    onSelect,
    ...render(
      <PitcherTable
        results={results}
        selectedPitcherName={null}
        onSelect={onSelect}
      />,
    ),
  }
}

function dataRows() {
  return screen.getAllByRole('row').slice(1)
}

describe('PitcherTable', () => {
  it('shows pitchers ordered by deviation score with their overall rank', () => {
    renderTable()
    const rows = dataRows()

    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent('Zulu, Zack')
    expect(within(rows[0]).getByText('1')).toBeInTheDocument()
    expect(rows[2]).toHaveTextContent('Mike, Moe')
    expect(within(rows[2]).getByText('3')).toBeInTheDocument()
  })

  it('calls onSelect when a row is clicked', async () => {
    const user = userEvent.setup()
    const { onSelect } = renderTable()

    await user.click(screen.getByText('Alpha, Amy'))

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ pitcherName: 'Alpha, Amy', rank: 2 }),
    )
  })

  it('filters by pitcher name or arm slot', async () => {
    const user = userEvent.setup()
    renderTable()

    await user.type(
      screen.getByRole('searchbox', { name: /search pitchers/i }),
      'sidearm',
    )

    expect(screen.getByText('Zulu, Zack')).toBeInTheDocument()
    expect(screen.queryByText('Alpha, Amy')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 3 pitchers')).toBeInTheDocument()
  })

  it('sorts by pitcher name while keeping the overall rank', async () => {
    const user = userEvent.setup()
    renderTable()

    const pitcherHeader = screen.getByRole('button', { name: /^pitcher$/i })
    await user.click(pitcherHeader)

    expect(pitcherHeader.closest('th')).toHaveAttribute(
      'aria-sort',
      'ascending',
    )
    expect(dataRows()[0]).toHaveTextContent('Alpha, Amy')
    expect(within(dataRows()[2]).getByText('1')).toBeInTheDocument()

    await user.click(pitcherHeader)
    expect(dataRows()[0]).toHaveTextContent('Zulu, Zack')
  })

  it('shows an empty message when no pitcher matches', async () => {
    const user = userEvent.setup()
    renderTable()

    await user.type(
      screen.getByRole('searchbox', { name: /search pitchers/i }),
      'nobody',
    )

    expect(
      screen.getByText('No pitchers match “nobody”.'),
    ).toBeInTheDocument()
  })
})

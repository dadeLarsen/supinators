import { useEffect, useRef } from 'react'
import type { MouseEvent } from 'react'
import { MovementChart } from './MovementChart'
import { CloseIcon } from './icons'
import { formatInches, formatScore } from '../lib/outliers'
import type { OutlierResult } from '../types'

interface MovementDialogProps {
  result: OutlierResult | null
  onClose: () => void
}

export function MovementDialog({ result, onClose }: MovementDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (result && !dialog.open) {
      dialog.showModal()
    } else if (!result && dialog.open) {
      dialog.close()
    }
  }, [result])

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) {
      dialogRef.current?.close()
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="movement-dialog"
      aria-labelledby="movement-dialog-title"
      onClose={onClose}
      onClick={handleBackdropClick}
    >
      {result && (
        <div className="dialog-panel">
          <header className="dialog-header">
            <div>
              <p className="dialog-eyebrow">Pitch movement comparison</p>
              <h2 id="movement-dialog-title">{result.pitcherName}</h2>
              <span className="slot-badge">
                {result.armSlotCategory ?? 'Arm slot unavailable'}
              </span>
            </div>
            <button
              type="button"
              className="icon-button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close pitch movement comparison"
            >
              <CloseIcon className="icon-button__svg" />
            </button>
          </header>

          <MovementChart result={result} />

          <div className="dialog-details">
            <div className="score-card">
              <span className="score-card__label">Deviation score</span>
              <strong className="score-card__value">
                {formatScore(result.deviationScore)}
              </strong>
              <span className="score-card__hint">distance × (1 + anomaly)</span>
            </div>
            <div className="score-card">
              <span className="score-card__label">ML anomaly score</span>
              <strong className="score-card__value">
                {formatScore(result.mlAnomalyScore)}
              </strong>
              <span className="score-card__hint">Isolation Forest · 0–1</span>
            </div>
            <div className="movement-card">
              <div className="movement-card__row movement-card__row--head">
                <span>Movement</span>
                <span>H</span>
                <span>V</span>
              </div>
              <div className="movement-card__row">
                <span className="movement-card__name">
                  <i className="legend-dot legend-dot--actual" />
                  Actual
                </span>
                <span>{formatInches(result.actualMovement.horizBreak)}</span>
                <span>{formatInches(result.actualMovement.inducedVertBreak)}</span>
              </div>
              <div className="movement-card__row">
                <span className="movement-card__name">
                  <i className="legend-dot legend-dot--average" />
                  Average
                </span>
                <span>{formatInches(result.slotAverageMovement.horizBreak)}</span>
                <span>{formatInches(result.slotAverageMovement.inducedVertBreak)}</span>
              </div>
            </div>
          </div>

          <p className="dialog-note">
            The deviation score is the geometric distance between this pitcher&apos;s
            four-seam movement and the average for their arm-slot group, scaled by an
            Isolation Forest anomaly score. Higher scores indicate a more unusual
            fastball profile relative to peers.
          </p>
        </div>
      )}
    </dialog>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { fetchOutliers } from '../api/outliers'
import type { OutlierResult } from '../types'

type OutlierState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; results: OutlierResult[] }

export function useOutliers() {
  const [requestId, setRequestId] = useState(0)
  const [state, setState] = useState<OutlierState>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()

    fetchOutliers(controller.signal)
      .then((results) => {
        if (!controller.signal.aborted) {
          setState({ status: 'ready', results })
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({
          status: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'Unable to load Statcast pitch data.',
        })
      })

    return () => controller.abort()
  }, [requestId])

  const reload = useCallback(() => {
    setState({ status: 'loading' })
    setRequestId((current) => current + 1)
  }, [])

  return { ...state, reload }
}

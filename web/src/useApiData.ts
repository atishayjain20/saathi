import { useEffect, useState } from 'react'
import { api, ApiError, errorMessages } from './api'

/** Loads `path` once (and again on retry). `setData` lets a page change the list after an action, e.g. remove a card. */
export function useApiData<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: string[]; /** HTTP status of the failed call (0 when the server could not be reached). */ errorStatus?: number; loading: boolean }>({ loading: true })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stale = false
    api<T>(path)
      .then((data) => !stale && setState({ data, loading: false }))
      .catch((error) => !stale && setState({ error: errorMessages(error), errorStatus: error instanceof ApiError ? error.status : undefined, loading: false }))
    return () => {
      stale = true
    }
  }, [path, attempt])

  return {
    ...state,
    setData: (data: T) => setState({ data, loading: false }),
    retry: () => {
      setState({ loading: true })
      setAttempt((n) => n + 1)
    },
  }
}

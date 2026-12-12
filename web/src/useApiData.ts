import { useEffect, useState } from 'react'
import { api, errorMessages } from './api'

/** Loads `path` once (and again on retry). `setData` lets a page change the list after an action, e.g. remove a card. */
export function useApiData<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: string[]; loading: boolean }>({ loading: true })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let stale = false
    api<T>(path)
      .then((data) => !stale && setState({ data, loading: false }))
      .catch((error) => !stale && setState({ error: errorMessages(error), loading: false }))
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

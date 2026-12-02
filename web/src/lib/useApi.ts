import { useCallback, useEffect, useState } from 'react';
import { buildUrl, describeError, getCached, type Params } from '../api/client';

export interface ApiState<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  retry: () => void;
}

/** Cached GET for a detail section. Pass `null` as the path to skip the request. */
export function useApi<T>(path: string | null, params?: Params): ApiState<T> {
  const url = path ? buildUrl(path, params) : null;
  const [state, setState] = useState<{ url: string | null; data?: T; error: string | null; loading: boolean }>({
    url,
    error: null,
    loading: url !== null,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!url) {
      setState({ url, error: null, loading: false });
      return;
    }
    let cancelled = false;
    setState({ url, error: null, loading: true });
    getCached<T>(url)
      .then((data) => {
        if (!cancelled) setState({ url, data, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ url, error: describeError(error), loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [url, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // While the URL is changing, the previous result must not be shown for the new one.
  if (state.url !== url) return { data: undefined, error: null, loading: url !== null, retry };
  return { data: state.data, error: state.error, loading: state.loading, retry };
}

import { useEffect, useState } from 'react';

export function useResource(load, key) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    function settle(value) {
      if (!controller.signal.aborted) setResult({ key, attempt, ...value });
    }
    load(key, controller.signal).then((data) => settle({ data }), (error) => settle({ error }));
    return () => controller.abort();
  }, [load, key, attempt]);
  const current = result?.key === key && result?.attempt === attempt ? result : null;
  return { ...current, loading: !current, retry: () => setAttempt((value) => value + 1) };
}

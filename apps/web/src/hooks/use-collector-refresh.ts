import { useFeatures } from '@/lib/features';

/** The shape every collector-backed response shares. */
export interface CollectorBacked {
  poller: { intervalSeconds: number };
}

const FLOOR_SECONDS = 10;
const FALLBACK_SECONDS = 30;

/**
 * How often a collector-backed page re-reads the API.
 *
 * The server polls the fleet on its own schedule and the page reads what was
 * stored, so there is nothing new to fetch before the next cycle — asking
 * sooner costs requests and returns the same bytes. The portal-wide
 * `uiRefreshSeconds` still applies when it is *slower*, for an operator who
 * deliberately wants a quieter page on a thin link.
 *
 * Pass the result straight to `refetchInterval`: it reads the interval out of
 * whatever the query last received, so it follows a change made in Settings
 * without a reload.
 */
export function useCollectorRefetchInterval<TData extends CollectorBacked>(): (query: {
  state: { data: TData | undefined };
}) => number {
  const { data } = useFeatures();
  const configured = data?.state['platform']?.values['uiRefreshSeconds'];
  const uiRefreshSeconds =
    typeof configured === 'number' && configured >= 5 ? configured : FALLBACK_SECONDS;

  return (query) => {
    const cycleSeconds = query.state.data?.poller.intervalSeconds ?? FALLBACK_SECONDS;
    return Math.max(FLOOR_SECONDS, cycleSeconds, uiRefreshSeconds) * 1000;
  };
}

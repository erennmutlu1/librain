/*
 * lb_run for the Discover, Ask and Compare screens (lib/track.ts, web/TRACKING.md):
 * a run started, then finished or failed, how long it took, and whether it went
 * out with the visitor's own keys. Never the topics, the question or the keys.
 */
import { ApiError, isAbortError, isNoRecording } from '../api/errors';
import { hasBothProviderKeys } from '../api/providerKeys';
import { track, tracking, type RunErr, type RunMode } from './track';

/** Why a run failed, as a short code. */
export function runErr(error: unknown): RunErr {
  if (isAbortError(error)) return 'cancel';
  if (isNoRecording(error)) return 'no_recording';
  if (!(error instanceof ApiError)) return 'other';
  if (error.provider) return 'provider';
  if (error.kind !== 'http') return error.kind === 'network' || error.kind === 'parse' || error.kind === 'stream' ? error.kind : 'other';
  if (error.status === 401) return 'keys';
  if (error.status === 429) return 'rate_limit';
  if (error.status === 400 || error.status === 422) return 'bad_request';
  return error.status >= 500 ? 'server' : 'http';
}

/**
 * One run: lb_run `start` now, then `done` or `fail` with how long it took.
 * `keys`: it went to the API with the visitor's own keys (Live, both keys
 * saved); a Recorded replay is always false. Returns the call's own result,
 * or rethrows its error.
 */
export async function trackRun<T>(mode: RunMode, live: boolean, call: () => Promise<T>): Promise<T> {
  const keys = tracking() && live && hasBothProviderKeys();
  const started = performance.now();
  const ms = () => Math.min(3_600_000, Math.round(performance.now() - started));
  track('lb_run', { mode, phase: 'start', keys });
  try {
    const result = await call();
    track('lb_run', { mode, phase: 'done', keys, ms: ms() });
    return result;
  } catch (error) {
    track('lb_run', { mode, phase: 'fail', keys, ms: ms(), err: runErr(error) });
    throw error;
  }
}

/** Recorded mode turned a run down before it started: the inputs match no recording. */
export function trackNoRecording(mode: RunMode): void {
  track('lb_run', { mode, phase: 'fail', keys: false, err: 'no_recording' });
}

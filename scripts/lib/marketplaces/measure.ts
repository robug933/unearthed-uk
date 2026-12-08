/**
 * Time a request to the outside world and record how it went. Recording never gets in the way:
 * if it throws, the lookup carries on.
 */
import type { LookupContext, LookupEvent, LookupOutcome } from './types.ts';

export async function measured<T>(
  ctx: LookupContext,
  what: Pick<LookupEvent, 'marketplace' | 'what' | 'via'>,
  run: () => Promise<T>,
  judge: (result: T) => { outcome: LookupOutcome; httpStatus?: number | undefined },
): Promise<T> {
  const started = Date.now();
  let result: T;
  try {
    result = await run();
  } catch (e) {
    note(ctx, { ...what, outcome: outcomeOfError(e), httpStatus: 0, ms: Date.now() - started });
    throw e;
  }
  const { outcome, httpStatus } = judge(result);
  note(ctx, { ...what, outcome, httpStatus: httpStatus ?? 0, ms: Date.now() - started });
  return result;
}

function note(ctx: LookupContext, e: Omit<LookupEvent, 'caller'>) {
  try {
    ctx.record?.({ caller: ctx.caller, ...e });
  } catch {
    // Counting is best effort.
  }
}

export const outcomeOfError = (e: unknown): 'timeout' | 'network' => {
  const name = (e as Error)?.name;
  return name === 'TimeoutError' || name === 'AbortError' || /timed? ?out/i.test(String((e as Error)?.message)) ? 'timeout' : 'network';
};

/** For a failed fetch's message: was it a timeout? */
export const outcomeOfMessage = (message: string): 'timeout' | 'network' => (/timed? ?out|aborted/i.test(message) ? 'timeout' : 'network');

export const outcomeOfStatus = (status: number): LookupOutcome =>
  status === 404 || status === 410 ? 'not-found' : status === 429 ? 'rate-limited' : status === 401 || status === 403 ? 'unauthorised' : status >= 400 ? 'http-error' : 'ok';

/** For an answer we know failed: its outcome, never "ok". */
export const failureOfStatus = (status: number): Exclude<LookupOutcome, 'ok'> => {
  const o = outcomeOfStatus(status);
  return o === 'ok' ? 'failed' : o;
};

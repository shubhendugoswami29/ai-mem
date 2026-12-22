/** Runs an importer generator to completion synchronously (CLI). */
export function drain<T>(steps: Generator<void, T>): T {
  let next = steps.next();
  while (!next.done) next = steps.next();
  return next.value;
}

/** Runs an importer generator, handing control back to the event loop between steps (daemon). */
export async function drainAsync<T>(steps: Generator<void, T>, signal?: AbortSignal): Promise<T> {
  let next = steps.next();
  while (!next.done) {
    await Bun.sleep(0);
    if (signal?.aborted) {
      steps.return(undefined as T);
      throw new Error("Import aborted");
    }
    next = steps.next();
  }
  return next.value;
}

import {AsyncLocalStorage} from 'node:async_hooks';

// The Worker owns the lifetime; retain the actual per-request context across
// Vinext's server routing without storing one visitor's context globally.
type Lifetime = Pick<ExecutionContext, 'waitUntil'>;
const current = new AsyncLocalStorage<Lifetime>();

export function withWorkerLifetime<T>(context: Lifetime, handle: () => T): T {
  return current.run(context, handle);
}

export function continueAfterResponse(work: () => Promise<void>): void {
  const context = current.getStore();
  if (context) context.waitUntil(work());
}

// Keep an already-authorized operation attached to this request's Worker
// lifetime if the browser disconnects. This protects the current operation;
// it is not an unlimited background scheduler for the remaining queue.
export function retainAfterDisconnect<T>(operation: Promise<T>): Promise<T> {
  const context = current.getStore();
  if (context) context.waitUntil(operation.then(() => undefined, () => undefined));
  return operation;
}

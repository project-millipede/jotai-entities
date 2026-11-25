/**
 * The two Node functions the garbage-collection tests use, declared by hand.
 *
 * The project does not depend on `@types/node`: the library itself uses no
 * Node API. Only what `garbage-collector.ts` calls is declared here, with the
 * types Node documents for it.
 */

declare module 'node:v8' {
  /** Sets V8 command line flags while the process is running. */
  export function setFlagsFromString(flags: string): void;
}

declare module 'node:vm' {
  /** Runs code in a new context and returns its result. */
  export function runInNewContext(code: string): unknown;
}

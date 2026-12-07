"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * Reports whether rendering has moved to the client. Used to keep
 * date-dependent UI out of the prerendered HTML, which would otherwise
 * hydrate with stale text when a static build ages.
 *
 * @returns `false` during prerendering, `true` in the browser.
 */
export function useMounted(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

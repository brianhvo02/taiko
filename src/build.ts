import { buildOf } from './shared/build-info';

/** Set by the build (`define` in `vite.config.ts`). */
declare const __TAIKO_BUILD__: unknown;

/** Which build this player is. */
export const BUILD = buildOf(typeof __TAIKO_BUILD__ === 'undefined' ? undefined : __TAIKO_BUILD__);

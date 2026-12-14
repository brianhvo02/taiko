import { buildOf } from '../../src/shared/build-info';

/** Set by the build (`define` in `server/build.mjs`); a server run straight from its sources has none. */
declare const __TAIKO_BUILD__: unknown;

/** Which build this server is. Reported to paired devices by `GET me`; `GET health` gives its version number alone. */
export const BUILD = buildOf(typeof __TAIKO_BUILD__ === 'undefined' ? undefined : __TAIKO_BUILD__);

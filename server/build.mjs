// Bundles the server into one file, server/dist/server.mjs, which needs only Node to run.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { readBuildInfo } from '../scripts/build-info.ts';

// fileURLToPath, not URL.pathname: on Windows the latter gives "/C:/...".
const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));

// Which build this is (server/src/build.ts): the version from the newest release tag, the channel from TAIKO_CHANNEL.
const info = readBuildInfo();
console.log(`taiko-server ${info.version} ${info.channel} (${info.commit})`);

await build({
  entryPoints: [here('src/main.ts')],
  outfile: here('dist/server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  define: { __TAIKO_BUILD__: JSON.stringify(info) },
  logLevel: 'info',
});

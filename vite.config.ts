import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { readBuildInfo } from './scripts/build-info.ts';

export default defineConfig({
  plugins: [react()],
  // Which build this is (src/build.ts): the version from the newest release tag, the channel from TAIKO_CHANNEL.
  define: { __TAIKO_BUILD__: JSON.stringify(readBuildInfo()) },
  test: {
    // Tests that need a DOM (the lyric parsers) ask for jsdom with a `@vitest-environment jsdom` comment.
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'server/**/*.test.ts', 'scripts/**/*.test.ts'],
  },
});
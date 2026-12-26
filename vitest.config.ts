import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: [
      'tests/game.test.ts',
      'tests/question-clock.test.ts',
      'tests/game-timeout.test.ts',
      'tests/history.test.ts',
      'tests/canonical.test.ts',
      'tests/display-scanner.test.ts',
      'tests/settings-edits.test.ts',
      'tests/display-presence.test.ts',
      'tests/game-effects.test.ts',
      'tests/connection-recovery.test.ts',
      'tests/buzz-feedback.test.ts',
      'tests/display-audio.test.ts',
      'tests/ui-rendering.test.ts',
    ],
  },
});

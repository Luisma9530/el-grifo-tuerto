import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.js';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      include: ['src/**/*.{test,spec}.{js,jsx}'],
      // Whole simulated fights ("Simular N veces") on the battle map take a few seconds under load
      testTimeout: 20000,
    },
  }),
);

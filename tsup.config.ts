import { defineConfig } from 'tsup';

const shared = {
  entry: ['src/index.ts'],
  sourcemap: true,
  treeshake: true,
  target: 'es2022',
} as const;

export default defineConfig([
  { ...shared, format: ['esm'], dts: true, clean: true },
  // The @noble packages are ES modules only: a CommonJS build that left them
  // outside would `require()` a module Node refuses to load that way before
  // 22.12. They are compiled into the CommonJS file.
  { ...shared, format: ['cjs'], noExternal: [/^@noble\//] },
]);

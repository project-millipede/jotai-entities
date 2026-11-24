import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'merge-v2/index': 'src/merge-v2/index.ts',
    'adapter/index': 'src/adapter/index.ts'
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  treeshake: true,
  sourcemap: false,
  target: 'es2022',
  outDir: 'dist',
  outExtensions: ({ format }) =>
    format === 'cjs'
      ? { js: '.cjs', dts: '.d.cts' }
      : { js: '.mjs', dts: '.d.ts' }
});

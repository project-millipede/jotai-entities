import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'merge-v2/index': 'src/merge-v2/index.ts',
    'adapter/index': 'src/adapter/index.ts'
  },
  format: ['esm', 'cjs'] as const,
  dts: true,
  clean: true,
  splitting: false,
  treeshake: true,
  sourcemap: false,
  target: 'es2022',
  outDir: 'dist',
  outExtension: ({ format }) => {
    if (format === 'esm') {
      return { js: '.mjs' };
    }

    if (format === 'cjs') {
      return { js: '.cjs' };
    }

    return { js: '.js' };
  }
});

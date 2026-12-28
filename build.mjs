// node build.mjs   builds the web app into dist/
import { build } from 'esbuild'
import { copyFileSync, rmSync } from 'node:fs'

rmSync('dist', { recursive: true, force: true })
const common = { outdir: 'dist', minify: true, target: 'es2022', logLevel: 'info' }
await build({
  ...common, entryPoints: { app: 'app.js' }, bundle: true, format: 'iife', legalComments: 'linked',
  // The all-backends build has Node's crypto as an optional fallback.
  external: ['crypto']
})
// A ready-made bundle that defines the global PonderSourceModules.
await build({ ...common, entryPoints: { 'data-modules': 'vendor/data-modules-d22c824.js' } })
for (const file of ['index.html', 'style.css', 'manifest.json', 'favicon.svg']) copyFileSync(file, `dist/${file}`)

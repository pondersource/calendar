// node build.mjs   builds the web app into dist/
import { build } from 'esbuild'
import { copyFileSync, rmSync } from 'node:fs'

// The browser tests can replace rs.js, see acceptance/rs-stub.
const stub = Boolean(process.env.RS_STUB)
const outdir = stub ? 'dist-stub' : 'dist'
rmSync(outdir, { recursive: true, force: true })
const common = { outdir, minify: true, target: 'es2022', logLevel: 'info' }
await build({
  ...common, entryPoints: { app: 'app.js' }, bundle: true, format: 'iife', legalComments: 'linked',
  alias: stub ? { remotestoragejs: './acceptance/rs-stub/index.mjs' } : {},
  // The all-backends build has Node's crypto as an optional fallback.
  external: ['crypto']
})
// A ready-made bundle that defines the global PonderSourceModules.
await build({ ...common, entryPoints: { 'data-modules': 'vendor/data-modules-7885378.js' } })
for (const file of ['index.html', 'style.css', 'manifest.json', 'favicon.svg']) copyFileSync(file, `${outdir}/${file}`)

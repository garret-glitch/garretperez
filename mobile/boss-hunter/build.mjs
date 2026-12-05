// Bundles the shared Boss Hunter component into a static, offline page for the Android app.
//   node build.mjs            -> dist/ (and copies into android/app/src/main/assets/www)
import * as esbuild from 'esbuild'
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const dist = join(here, 'dist')
rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })

await esbuild.build({
  entryPoints: [join(here, 'src/main.tsx')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome90'],
  jsx: 'automatic',
  outfile: join(dist, 'app.js'),
  define: { 'process.env.NODE_ENV': '"production"' },
  // React lives in the website's node_modules (one copy, shared with the site)
  nodePaths: [join(here, '../../node_modules')],
  logLevel: 'info',
})
cpSync(join(here, 'web'), dist, { recursive: true })

const assets = join(here, 'android/app/src/main/assets/www')
if (existsSync(join(here, 'android'))) {
  rmSync(assets, { recursive: true, force: true })
  mkdirSync(assets, { recursive: true })
  cpSync(dist, assets, { recursive: true })
  console.log('copied to', assets)
}

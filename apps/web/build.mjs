import { build } from 'esbuild'
import { copyFile, mkdir, rm } from 'node:fs/promises'

const pages = process.argv.includes('--static')
const outdir = pages ? '../../build/pages/CheckIT' : 'dist'
await rm(outdir, { recursive: true, force: true })
await mkdir(outdir, { recursive: true })
await build({
  entryPoints: ['src/index.jsx'],
  outdir,
  bundle: true,
  splitting: true,
  format: 'esm',
  jsx: 'automatic',
  target: 'es2022',
  define: { __STATIC__: JSON.stringify(pages) },
  loader: { '.woff2': 'file' },
  minify: true,
  logLevel: 'info',
  legalComments: 'linked'
})
for (const file of ['index.html', 'mark.svg']) await copyFile(file, outdir + '/' + file)

await copyFile('node_modules/pixelmatch/LICENSE', outdir + '/pixelmatch.LICENSE.txt')
await copyFile('../../runners/node_modules/jsonc-parser/LICENSE.md', outdir + '/jsonc-parser.LICENSE.txt')

if (pages) {
  await mkdir(outdir + '/reports')
  for (const file of process.argv.includes('--capture') ? ['runs.json'] : ['runs.json', 'dashboard.png', 'walkthrough.mp4', 'walkthrough.webm']) {
    await copyFile('../../reports/' + file, outdir + '/reports/' + file)
  }
}

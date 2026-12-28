import { build } from 'esbuild'
import { copyFile, mkdir, rm } from 'node:fs/promises'

await rm('dist', { recursive: true, force: true })
await mkdir('dist')
await build({
  entryPoints: ['src/index.jsx'],
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  jsx: 'automatic',
  target: 'es2022',
  define: { __STATIC__: JSON.stringify(process.argv.includes('--static')) },
  loader: { '.woff2': 'file' },
  minify: true,
  logLevel: 'info',
  legalComments: 'linked'
})
for (const file of ['index.html', 'mark.svg']) await copyFile(file, 'dist/' + file)

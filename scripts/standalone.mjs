// Package the actual built client for a local file preview. No dev server,
// API keys, web fonts on CDNs, hardware, analytics or model endpoint.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { extname } from 'node:path'

const text = (path) => readFileSync(path, 'utf8')
const data = (type, path) =>
  'data:' + type + ';base64,' + readFileSync('dist' + path).toString('base64')
let html = text('dist/index.html')
const licenses = readdirSync('docs/licenses')
  .filter((name) => name.endsWith('.txt'))
  .map((name) => name + '\n' + text('docs/licenses/' + name))
  .join('\n\n')
const worklet = text('dist/capture.js')
if (worklet.includes('</script>') || licenses.includes('-->'))
  throw Error('Unexpected embedded markup.')
html = html.replace(
  /<link rel="icon" href="([^"]+)" \/>/,
  (_, path) => '<link rel="icon" href="' + data('image/svg+xml', path) + '">',
)
html = html.replace(/<link rel="stylesheet" crossorigin href="([^"]+)">/, (_, path) => {
  const css = text('dist' + path).replace(
    /url\((\/assets\/[^)]+)\)/g,
    (_, file) => 'url(' + data('font/' + extname(file).slice(1), file) + ')',
  )
  return '<style>' + css + '</style>'
})
html = html.replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/, (_, path) => {
  const js = text('dist' + path).replace(/<\/script/gi, '<\\/script')
  return (
    '<script type="text/plain" id="standalone-capture">' +
    worklet +
    '</script>\n<script type="module">' +
    js +
    '</script>'
  )
})
if (
  !html.includes('standalone-capture') ||
  html.includes('src="/assets') ||
  html.includes('href="/assets')
)
  throw Error('Unexpected Vite output. Check embedded resources.')
writeFileSync('dist/AI-SoundGuy.html', html + '\n<!--\n' + licenses + '\n-->\n')
console.log('Wrote dist/AI-SoundGuy.html')

// Uploads dist/ to Cloudflare Workers static assets in two steps, for environments where the
// account-authorised API calls have to be made by a separate tool. Most people should use
// `npx wrangler deploy` (see wrangler.jsonc) instead.
//   CLOUDFLARE_ACCOUNT_ID=... node tools/deploy.mjs manifest              -> prints the asset manifest JSON
//   CLOUDFLARE_ACCOUNT_ID=... node tools/deploy.mjs upload <session.json> -> uploads missing files, prints the completion token
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, extname } from 'node:path'

const DIST = new URL('../dist/', import.meta.url).pathname
const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' }

function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}
const files = walk(DIST).map((p) => {
  const body = readFileSync(p)
  const b64 = body.toString('base64')
  const hash = createHash('sha256').update(b64 + extname(p).slice(1)).digest('hex').slice(0, 32)
  return { path: '/' + relative(DIST, p), hash, size: body.length, b64, type: TYPES[extname(p)] ?? 'application/octet-stream' }
})

const [cmd, arg] = process.argv.slice(2)
if (cmd === 'manifest') {
  console.log(JSON.stringify(Object.fromEntries(files.map((f) => [f.path, { hash: f.hash, size: f.size }]))))
} else if (cmd === 'upload') {
  const session = JSON.parse(readFileSync(arg, 'utf8'))
  let token = session.jwt
  for (const bucket of session.buckets ?? []) {
    let j
    for (let attempt = 0; ; attempt++) {
      const form = new FormData()
      for (const hash of bucket) {
        const f = files.find((x) => x.hash === hash)
        form.append(hash, new File([f.b64], hash, { type: f.type }), hash)
      }
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/assets/upload?base64=true`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.jwt}` },
        body: form,
      })
      j = await r.json()
      if (j.success) {
        console.error(`uploaded ${bucket.length} file(s): ${r.status}`)
        break
      }
      // Cloudflare asks uploads to slow down now and then: wait and try the bucket again
      if (attempt >= 5 || !j.errors?.some((e) => e.code === 971)) throw new Error(JSON.stringify(j.errors))
      await new Promise((ok) => setTimeout(ok, 6000 * (attempt + 1)))
    }
    if (j.result?.jwt) token = j.result.jwt
  }
  console.log(token)
}

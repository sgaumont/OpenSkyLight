// Copy the kiosk's nightly backups off the tablet onto this PC: `npm run pull-backups`
// (deploy.mjs also runs it after every deploy).
//
// The portable kiosk puts each nightly backup in a `backups` folder beside its exe (v0.8.194), i.e.
// inside the share named in `deploy.local` ("target"). They're copied to `"backups"` in deploy.local,
// or %USERPROFILE%\OpenSkyLight backups. Nothing here is ever deleted: it's the copy that survives a
// dead tablet. To restore one, put it on the tablet and use Settings → General → Backups.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const configPath = join(root, 'deploy.local')
const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {}
const target = opt('--target') ?? config.target
if (!target) {
  console.error(`No "target" in ${configPath} (the tablet's shared folder).`)
  process.exit(1)
}
const from = join(target, 'backups')
const to = opt('--to') ?? config.backups ?? join(homedir(), 'OpenSkyLight backups')
const NAME = /^openskylight-\d{4}-\d{2}-\d{2}\.db$/

if (!existsSync(target)) {
  console.error(`Can't reach ${target} (is the tablet on?).`)
  process.exit(1)
}
if (!existsSync(from)) {
  console.log(`No backups in ${from} yet: the kiosk (0.8.194 or newer) puts one there each night.`)
  process.exit(0)
}
mkdirSync(to, { recursive: true })
const names = readdirSync(from).filter((n) => NAME.test(n)).sort()
let copied = 0
for (const n of names) {
  const src = join(from, n)
  const dest = join(to, n)
  // today's file is rewritten if the kiosk backs up again the same day: copy it when it changed
  if (existsSync(dest) && statSync(dest).size === statSync(src).size && statSync(dest).mtimeMs >= statSync(src).mtimeMs) continue
  copyFileSync(src, `${dest}.part`)
  renameSync(`${dest}.part`, dest)
  copied++
}
const newest = names.at(-1)
console.log(
  `Backups: ${copied} copied to ${to} (${names.length} on the tablet${newest ? `, newest ${newest.slice(13, 23)}` : ''}).`
)

// E2E (v0.8.246): "More apps for phones" — an APK + sidecar in build/phone-apps shows up in
// Settings with a download QR, and the QR's link serves the APK. Run after `npm run build`.
//   node scripts/e2e-phone-apps.mjs [screenshot.png]
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const electronPath = require('electron')
const root = resolve(import.meta.dirname, '..')
const userData = mkdtempSync(join(tmpdir(), 'osl-phone-apps-'))
const PORT = 8424
const shot = process.argv[2]

// dev runs read build/phone-apps (the packaged kiosk reads phone-apps next to its exe)
const appsDir = join(root, 'build', 'phone-apps')
mkdirSync(appsDir, { recursive: true })
writeFileSync(join(appsDir, 'e2e-test-app.apk'), 'PK e2e apk bytes')
writeFileSync(join(appsDir, 'e2e-test-app.json'), JSON.stringify({ name: 'E2E Test App', version: '9.9.9' }))

const app = await electron.launch({
  executablePath: electronPath,
  args: ['out/main/index.js', '--windowed'],
  env: { ...process.env, OSL_USER_DATA: userData }
})
try {
  const page = await app.firstWindow()
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.getByLabel('Settings').waitFor({ timeout: 20000 })
  await page.evaluate(async (port) => {
    await window.osl.invoke('settings:set', { patch: { companion: { enabled: true, port } } })
    await new Promise((r) => setTimeout(r, 500))
  }, PORT)

  await page.getByLabel('Settings').click()
  await page.getByText('General', { exact: true }).click() // the phones section lives under General
  const row = page.locator('[data-phone-app="E2E Test App"]')
  await row.scrollIntoViewIfNeeded({ timeout: 10000 })
  const text = await row.innerText()
  if (!text.includes('version 9.9.9')) throw new Error(`row text: ${text}`)
  await row.getByText('Get it on a phone').click()
  const dialog = page.locator('[data-android-app-qr]')
  await dialog.waitFor({ timeout: 5000 })
  const link = (await dialog.locator('p').first().innerText()).trim()
  if (!link.endsWith('/app/more/e2e-test-app.apk')) throw new Error(`QR link: ${link}`)
  if (shot) await page.screenshot({ path: shot })

  // the link the QR encodes, fetched on this machine (127.0.0.1 instead of the LAN address)
  const res = await fetch(`http://127.0.0.1:${PORT}/app/more/e2e-test-app.apk`)
  if (res.status !== 200 || (await res.text()) !== 'PK e2e apk bytes') throw new Error(`download: ${res.status}`)
  console.log('✓ phone apps: listed in Settings, QR →', link, '→ 200')
} finally {
  await app.close()
  rmSync(join(appsDir, 'e2e-test-app.apk'), { force: true })
  rmSync(join(appsDir, 'e2e-test-app.json'), { force: true })
  rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

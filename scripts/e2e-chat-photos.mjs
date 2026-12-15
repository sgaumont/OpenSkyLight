// Chat pictures end to end: a phone-sized window sends pictures, the tablet (1440×960) shows them in
// the pop-up and on the Chat screen, full screen on a tap. Screenshots in shots/. Run after `npm run build`.
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const electronPath = createRequire(import.meta.url)('electron')
const userData = mkdtempSync(join(tmpdir(), 'osl-chatphotos-'))
const photosDir = join(userData, 'chat-photos')
mkdirSync('shots', { recursive: true })
const PORT = 8431
const env = { ...process.env, OSL_USER_DATA: userData }
delete env.ELECTRON_RUN_AS_NODE
const check = (what, ok) => {
  console.log(`${ok ? '✓' : '✗'} ${what}`)
  if (!ok) process.exitCode = 1
}
const files = () => (existsSync(photosDir) ? readdirSync(photosDir) : [])

const app = await electron.launch({ executablePath: electronPath, args: ['out/main/index.js', '--windowed'], env })
try {
  const page = await app.firstWindow()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 960))
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()))
  await page.waitForSelector('header', { timeout: 15000 })
  await page.waitForTimeout(1500)
  const token = await page.evaluate(async (port) => {
    const inv = async (ch, p) => {
      const res = await window.osl.invoke(ch, p)
      if (!res.ok) throw new Error(`${ch}: ${res.error?.message}`)
      return res.data
    }
    await inv('settings:set', { patch: { companion: { enabled: true, port } } })
    await new Promise((r) => setTimeout(r, 500))
    return (await inv('companion:issueToken', undefined)).url.split('#t=')[1]
  }, PORT)

  // test pictures: a landscape "photo" larger than the tablet, and a tall one
  const picture = async (w, h, label) =>
    Buffer.from(
      await page.evaluate(
        ([w, h, label]) => {
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          const x = c.getContext('2d')
          const g = x.createLinearGradient(0, 0, w, h)
          g.addColorStop(0, '#4aa3df')
          g.addColorStop(1, '#f2a65a')
          x.fillStyle = g
          x.fillRect(0, 0, w, h)
          x.fillStyle = '#fff'
          x.font = `bold ${Math.round(w / 8)}px sans-serif`
          x.textAlign = 'center'
          x.fillText(label, w / 2, h / 2)
          x.lineWidth = 60
          x.strokeStyle = '#c0392b'
          x.strokeRect(0, 0, w, h)
          return c.toDataURL('image/jpeg', 0.9).split(',')[1]
        },
        [w, h, label]
      ),
      'base64'
    )
  const wide = { name: 'wide.jpg', mimeType: 'image/jpeg', buffer: await picture(4000, 3000, 'WIDE') }
  const tall = { name: 'tall.jpg', mimeType: 'image/jpeg', buffer: await picture(3000, 4000, 'TALL') }

  const opened = app.waitForEvent('window', { timeout: 10000 })
  await app.evaluate(({ BrowserWindow }, { port, token }) => {
    void new BrowserWindow({ width: 376, height: 780, useContentSize: true, show: true }).loadURL(`http://127.0.0.1:${port}/#t=${token}`)
  }, { port: PORT, token })
  const phone = await opened
  await phone.getByRole('button', { name: /Chat/ }).first().click()
  await phone.waitForSelector('[data-chat-composer]')
  await phone.waitForTimeout(500)
  await phone.screenshot({ path: 'shots/chatphoto-1-phone-empty.png' })

  // one picture with words
  await phone.setInputFiles('[data-chat-photo-input]', [wide])
  await phone.waitForSelector('[data-chat-picked] img')
  await phone.getByLabel('Message', { exact: true }).fill('Look at this!')
  await phone.waitForTimeout(300)
  await phone.screenshot({ path: 'shots/chatphoto-2-phone-picked.png' })
  await phone.getByRole('button', { name: 'Send' }).click()
  await phone.waitForSelector('[data-chat-message] [data-chat-photo] img')
  check('the picture is stored on the tablet', files().length === 1)
  check('the box is empty again', (await phone.locator('[data-chat-picked]').count()) === 0 && (await phone.getByLabel('Message', { exact: true }).inputValue()) === '')

  const popup = page.getByRole('alertdialog', { name: 'Family chat' })
  await popup.locator('[data-chat-photo] img').waitFor()
  await page.waitForTimeout(600)
  const loaded = (root) => root.locator('[data-chat-photo] img').evaluateAll((els) => els.every((i) => i.complete && i.naturalWidth > 0))
  check('the tablet pop-up shows it', await loaded(popup))
  await page.screenshot({ path: 'shots/chatphoto-3-tablet-popup.png' })
  await popup.locator('[data-chat-photo]').click()
  await page.waitForSelector('[data-chat-photo-viewer]')
  await page.waitForTimeout(300)
  await page.screenshot({ path: 'shots/chatphoto-4-tablet-full.png' })
  await page.locator('[data-chat-photo-viewer]').click()
  check('a tap closes it, the pop-up stays', (await page.locator('[data-chat-photo-viewer]').count()) === 0 && (await popup.isVisible()))

  // two at once, no words; one picked by mistake and taken out first
  await phone.setInputFiles('[data-chat-photo-input]', [tall, wide, tall])
  await phone.waitForFunction(() => document.querySelectorAll('[data-chat-picked] img').length === 3)
  await phone.getByLabel('Remove picture').nth(2).click()
  await phone.getByRole('button', { name: 'Send' }).click()
  await phone.waitForFunction(() => document.querySelectorAll('[data-chat-message] [data-chat-photo] img').length === 3)
  check('three messages, three files', files().length === 3)
  await phone.waitForTimeout(500)
  check('the phone stays at the newest message', await phone.evaluate(() => { const e = document.querySelector('[data-chat-scroll]'); return e.scrollHeight - e.scrollTop - e.clientHeight < 4 }))
  await phone.screenshot({ path: 'shots/chatphoto-5-phone-sent.png' })
  await phone.locator('[data-chat-photo]').nth(1).click()
  await phone.waitForSelector('[data-chat-photo-viewer]')
  await phone.waitForTimeout(500)
  await phone.screenshot({ path: 'shots/chatphoto-6-phone-full.png' })
  await phone.locator('[data-chat-photo-viewer]').click()

  await page.waitForFunction(() => document.querySelectorAll('[role=alertdialog] [data-chat-photo] img').length === 3)
  await page.waitForTimeout(600)
  await page.screenshot({ path: 'shots/chatphoto-7-tablet-popup3.png' })
  const seen = popup.getByRole('button', { name: /Seen/ })
  const box = await seen.boundingBox()
  check('✓ Seen is on screen with three pictures', !!box && box.y + box.height < 940)
  await seen.click()
  await popup.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: /^Chat/ }).first().click()
  const view = page.locator('[data-chats-view]')
  await view.locator('[data-chat-photo] img').nth(2).waitFor()
  await page.waitForTimeout(600)
  check('the Chat screen shows all three', await loaded(view))
  await page.screenshot({ path: 'shots/chatphoto-8-tablet-chat.png' })

  // a picture that isn't one
  await phone.setInputFiles('[data-chat-photo-input]', [{ name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('nope') }])
  await phone.getByRole('alert').waitFor()
  check('an unreadable picture says so', /Couldn't read broken.jpg/.test(await phone.getByRole('alert').innerText()))

  // only chat pictures come out of osl-photo://chat/
  const escape = await page.evaluate(() => new Promise((r) => { const i = new Image(); i.onload = () => r(true); i.onerror = () => r(false); i.src = 'osl-photo://chat/..%2Fopenskylight.db' }))
  check('no other file is served', escape === false)

  await phone.getByLabel('Clear chat history').click()
  await phone.getByRole('button', { name: 'Delete all' }).click()
  await phone.waitForSelector('[data-clear-chat-done]')
  check('clearing the chat deletes the pictures', files().length === 0)
} finally {
  await app.close()
  rmSync(userData, { recursive: true, force: true })
}

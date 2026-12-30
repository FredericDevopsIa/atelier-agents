// Petit serveur local de l'Atelier des agents.
//
// Le mod l'ouvre et lui écrit l'état du tableau sur l'entrée standard, une ligne JSON par mise à jour. Le
// serveur sert la page (web/index.html) et pousse chaque état au navigateur par un flux SSE (/events).
// Il n'écoute que sur 127.0.0.1.
//
// Chaque serveur a un jeton : la page l'a dans son adresse (?s=…) et vérifie qu'elle parle bien à son serveur,
// pour ne jamais montrer le tableau d'une autre session. Le serveur s'arrête quand le mod ferme son entrée, ou
// quand il n'en reçoit plus rien pendant 30 s (le mod envoie un battement toutes les 5 s) : un serveur resté
// d'un rechargement ne traîne donc pas.
//
// Argument facultatif : le chemin d'un journal où noter démarrage, port, arrêt.

import { createServer } from 'node:http'
import { readFile, appendFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { platform } from 'node:os'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'web')
const FIRST_PORT = 47317
const TOKEN = randomUUID().slice(0, 8)
const LOG = process.argv[2]
const SILENCE_MS = 30000
// Les réglages de la page (thème, son), partagés par toutes les sessions : à côté du journal.
const PREFS = LOG ? join(dirname(LOG), 'reglages.json') : undefined
const ALLOWED = { theme: ['dark', 'light'], son: ['on', 'off'], ouvrir: ['auto', 'off'] }
const readPrefs = async () => {
  const prefs = { theme: 'dark', son: 'on', ouvrir: 'auto' }
  if (!PREFS) return prefs
  try {
    const saved = JSON.parse(await readFile(PREFS, 'utf8'))
    for (const key of Object.keys(ALLOWED)) if (ALLOWED[key].includes(saved[key])) prefs[key] = saved[key]
  } catch {}

  return prefs
}

const log = text => {
  if (LOG) appendFile(LOG, `${new Date().toISOString()} pid=${process.pid} ${text}\n`).catch(() => {})
}

let last = '{"cards":[],"acts":{}}'
let heardAt = Date.now()
const clients = new Set()

const push = (res, data) => res.write(`data: ${data}\n\n`)

/* ─────────── Ouverture automatique : dès qu'un agent est lancé, si aucune fenêtre ne regarde ─────────── */
const REOPEN_AFTER_MS = 10 * 60 * 1000
let openedAt = 0
const BROWSERS = {
  win32: [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    `${process.env.LOCALAPPDATA ?? ''}/Google/Chrome/Application/chrome.exe`,
    'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/usr/bin/brave-browser', '/snap/bin/chromium'],
}
const detach = (command, args) => {
  try {
    spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } catch {}
}
async function autoOpen() {
  if (clients.size || Date.now() - openedAt < REOPEN_AFTER_MS || !server.listening) return
  if ((await readPrefs()).ouvrir === 'off') return
  openedAt = Date.now()
  const port = server.address().port
  const url = `http://127.0.0.1:${port}/?s=${TOKEN}`
  const exe = (BROWSERS[platform()] ?? BROWSERS.linux).find(path => existsSync(path))
  log(`ouverture automatique (${exe ?? 'navigateur par défaut'})`)
  if (process.env.ATELIER_DRY_OPEN) return void appendFile(process.env.ATELIER_DRY_OPEN, `${url}\n`).catch(() => {})
  if (exe) {
    const profile = join(LOG ? dirname(LOG) : ROOT, `navigateur-${port}`)
    return detach(exe, [`--app=${url}`, '--window-size=1320,820', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required'])
  }
  if (platform() === 'win32') detach('cmd', ['/c', 'start', '', url])
  else detach(platform() === 'darwin' ? 'open' : 'xdg-open', [url])
}
async function setPref(key, value) {
  if (!PREFS || !Object.hasOwn(ALLOWED, key) || !ALLOWED[key].includes(value)) return
  const prefs = await readPrefs()
  prefs[key] = value
  await writeFile(PREFS, JSON.stringify(prefs)).catch(() => {})
}

const stop = reason => {
  log(`arrêt : ${reason}`)
  setTimeout(() => process.exit(0), 50)
}

let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  heardAt = Date.now()
  buffer += chunk
  let at
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at).trim()
    buffer = buffer.slice(at + 1)
    if (!line || line === 'ping') continue
    if (line === 'autoopen') {
      void autoOpen()
      continue
    }
    if (line.startsWith('pref ')) {
      const [, key, value] = line.split(' ')
      void setPref(key, value)
      continue
    }
    last = line
    for (const res of clients) push(res, line)
  }
})
process.stdin.on('end', () => stop('entrée fermée'))
setInterval(() => {
  if (Date.now() - heardAt > SILENCE_MS) stop('plus de nouvelles du mod')
}, 5000).unref()

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (url.pathname === '/whoami') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify({ token: TOKEN }))

    return
  }
  if (url.pathname === '/prefs') {
    const prefs = await readPrefs()
    const key = url.searchParams.get('k')
    const value = url.searchParams.get('v')
    if (req.method === 'POST' && PREFS && (url.searchParams.get('s') === TOKEN || req.headers['x-atelier'] === '1') && Object.hasOwn(ALLOWED, key) && ALLOWED[key].includes(value)) {
      prefs[key] = value
      await writeFile(PREFS, JSON.stringify(prefs)).catch(() => {})
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(prefs))

    return
  }
  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
    clients.add(res)
    push(res, last)
    const ping = setInterval(() => res.write(': ping\n\n'), 15000)
    req.on('close', () => {
      clearInterval(ping)
      clients.delete(res)
    })

    return
  }
  if (url.pathname === '/' || url.pathname === '/index.html') {
    try {
      const page = await readFile(join(ROOT, 'index.html'))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
      res.end(page)
    } catch {
      res.writeHead(500).end('Page introuvable')
    }

    return
  }
  if (url.pathname === '/gsap.min.js') {
    try {
      const code = await readFile(join(ROOT, 'gsap.min.js'))
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'max-age=86400' }).end(code)
    } catch {
      res.writeHead(404).end()
    }

    return
  }
  res.writeHead(url.pathname === '/favicon.ico' ? 204 : 404).end()
})

// Un seul écouteur « listening » : il annonce le port réellement obtenu, une seule fois.
let tried = FIRST_PORT
server.on('error', error => {
  if (error.code === 'EADDRINUSE' && tried < FIRST_PORT + 40) server.listen(++tried, '127.0.0.1')
  else {
    log(`erreur : ${error.message}`)
    process.stdout.write(`ERREUR ${error.message}\n`)
    process.exit(1)
  }
})
server.once('listening', () => {
  const { port } = server.address()
  log(`écoute sur ${port} (jeton ${TOKEN})`)
  process.stdout.write(`PORT ${port} TOKEN ${TOKEN}\n`)
})
log('démarrage')
server.listen(tried, '127.0.0.1')

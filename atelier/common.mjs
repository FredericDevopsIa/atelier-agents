// Ce que le hub, le hook et l'installeur partagent : chemins, port, ouverture de la fenêtre.
import { homedir, platform } from 'node:os'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const HERE = dirname(fileURLToPath(import.meta.url))
export const VERSION = '0.5.0'
export const PORT = Number(process.env.ATELIER_PORT) || 47300
export const HUB_URL = `http://127.0.0.1:${PORT}`
/** Le dossier personnel ; ATELIER_HOME le remplace, pour les essais. */
export const USER_HOME = process.env.ATELIER_HOME || homedir()
/** Là où l'Atelier s'installe et garde ses réglages. */
export const DATA = join(USER_HOME, '.atelier')

/** La page du tableau : à côté des scripts une fois installé, sinon celle du plugin dans le dépôt. */
export function pagePath() {
  const installed = join(HERE, 'web', 'index.html')

  return existsSync(installed) ? installed : join(HERE, '..', 'atelier-agents', 'web', 'index.html')
}

export const osName = () => (platform() === 'win32' ? 'windows' : platform() === 'darwin' ? 'macos' : 'linux')

const BROWSERS = {
  windows: [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    `${process.env.LOCALAPPDATA ?? ''}/Google/Chrome/Application/chrome.exe`,
    'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
  ],
  macos: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/brave-browser',
    '/snap/bin/chromium',
  ],
}

const detach = (command, args) => {
  try {
    spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref()

    return true
  } catch {
    return false
  }
}

/** Ouvre le tableau dans une petite fenêtre sans barre d'adresse, ou à défaut dans le navigateur par défaut. */
export function openWindow(url = `${HUB_URL}/`) {
  // Pour les essais : noter l'ouverture au lieu de lancer le navigateur.
  if (process.env.ATELIER_DRY_OPEN) {
    import('node:fs').then(fs => fs.appendFileSync(process.env.ATELIER_DRY_OPEN, `${url}\n`))

    return url
  }
  const os = osName()
  const exe = BROWSERS[os].find(path => existsSync(path))
  if (exe) {
    const flags = [
      `--app=${url}`, '--window-size=1320,820', `--user-data-dir=${join(DATA, 'navigateur')}`,
      '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
    ]
    if (detach(exe, flags)) return url
  }
  if (os === 'windows') detach('cmd', ['/c', 'start', '', url])
  else detach(os === 'macos' ? 'open' : 'xdg-open', [url])

  return url
}

/** Démarre le hub en arrière-plan, détaché du programme qui le lance. */
export function spawnHub() {
  return detach(process.execPath, [join(HERE, 'atelier.mjs'), 'hub'])
}

/** Le hub répond-il ? */
export async function hubAlive(timeout = 600) {
  try {
    const res = await fetch(`${HUB_URL}/whoami`, { signal: AbortSignal.timeout(timeout) })
    const who = await res.json()

    return who.app === 'atelier-hub' ? who : undefined
  } catch {
    return undefined
  }
}

/** Démarre le hub s'il ne tourne pas, et attend qu'il réponde. */
export async function ensureHub() {
  if (await hubAlive()) return true
  spawnHub()
  for (let i = 0; i < 25; i++) {
    await new Promise(done => setTimeout(done, 120))
    if (await hubAlive(300)) return true
  }

  return false
}

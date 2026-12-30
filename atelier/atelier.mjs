#!/usr/bin/env node
// Atelier des agents : un tableau en direct de tes agents de code (Claude, Codex, Gemini, OpenCode…).
//
//   atelier install [--only codex,gemini] [--no-open]   branche l'Atelier sur les agents trouvés
//   atelier open                                         ouvre le tableau
//   atelier auto on|off                                  ouvrir le tableau tout seul au lancement d'un agent
//   atelier status                                       dit ce qui tourne et ce qui est branché
//   atelier uninstall                                    débranche tout
//   atelier hook <agent>                                 (appelé par les agents) envoie un événement au hub
//   atelier hub                                          (interne) le serveur du tableau
import { HUB_URL, VERSION, ensureHub, hubAlive, openWindow } from './common.mjs'

const [command = 'help', ...rest] = process.argv.slice(2)

/** Appelé par un agent à chaque événement : lit le JSON sur l'entrée, l'envoie au hub, ne bloque jamais l'agent. */
async function hook(agent) {
  // Gemini veut du JSON sur la sortie ; Claude et Codex acceptent une sortie vide.
  let isDone = false
  const done = () => {
    if (isDone) return
    isDone = true
    if (agent === 'gemini') process.stdout.write('{}')
    process.exitCode = 0
  }
  // Filet de sécurité : jamais plus de 4 s, même si l'agent ne ferme pas l'entrée.
  setTimeout(() => {
    done()
    process.exit(0)
  }, 4000).unref()
  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) input += chunk
  const send = () => fetch(`${HUB_URL}/hook?agent=${encodeURIComponent(agent)}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-atelier': '1' }, body: input || '{}', signal: AbortSignal.timeout(800),
  })
  try {
    await send()
  } catch {
    if (await ensureHub()) await send().catch(() => {})
  }
  // Pas de process.exit ici : Node se ferme seul une fois tout rangé (sous Windows, sortir de force pendant
  // qu'une connexion se ferme peut planter).
  done()
}

switch (command) {
  case 'hook':
    await hook(rest[0] ?? 'autre')
    break
  case 'hub': {
    const { runHub } = await import('./hub.mjs')
    await runHub()
    break
  }
  case 'open': {
    if (!(await ensureHub())) {
      console.error("Le tableau n'a pas pu démarrer. Vérifie que Node.js 18 ou plus est installé (node --version).")
      process.exit(1)
    }
    console.log(`Atelier ouvert : ${openWindow()}`)
    break
  }
  case 'status': {
    const who = await hubAlive()
    console.log(who ? `Tableau en marche sur ${HUB_URL} (${who.sessions} session${who.sessions > 1 ? 's' : ''}).` : 'Tableau arrêté (il démarre tout seul au prochain événement).')
    const { status } = await import('./install.mjs')
    await status()
    break
  }
  case 'install': {
    const { install } = await import('./install.mjs')
    await install(rest)
    break
  }
  case 'uninstall': {
    const { uninstall } = await import('./install.mjs')
    await uninstall()
    break
  }
  case 'auto': {
    // « atelier auto off » : le tableau ne s'ouvre plus tout seul ; « atelier auto on » : à nouveau.
    const isOn = !/^(off|non|0)$/i.test(rest[0] ?? 'on')
    if (await ensureHub()) {
      await fetch(`${HUB_URL}/prefs?k=ouvrir&v=${isOn ? 'auto' : 'off'}`, { method: 'POST', headers: { 'x-atelier': '1' } }).catch(() => {})
    }
    console.log(isOn ? "Le tableau s'ouvrira tout seul dès qu'un agent est lancé." : 'Le tableau ne s\'ouvrira plus tout seul (atelier open pour l\'ouvrir).')
    break
  }
  case 'stop':
    await fetch(`${HUB_URL}/quit`, { method: 'POST', headers: { 'x-atelier': '1' } }).catch(() => {})
    console.log('Tableau arrêté.')
    break
  case '--version':
  case 'version':
    console.log(VERSION)
    break
  default:
    console.log(`Atelier des agents ${VERSION}

  atelier install      branche l'Atelier sur tes agents (Claude, Codex, Gemini, OpenCode)
      --only codex,gemini   seulement ceux-là
      --no-open             sans ouvrir le tableau à la fin
  atelier open         ouvre le tableau
  atelier status       ce qui tourne et ce qui est branché
  atelier auto off     ne plus ouvrir le tableau tout seul (auto on : à nouveau)
  atelier stop         arrête le tableau
  atelier uninstall    débranche tout`)
}

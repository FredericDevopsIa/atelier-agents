import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Activity, Card, MainTurn } from '../types'

/**
 * Atelier des agents : un tableau à côté de la discussion (ou en pleine fenêtre) qui suit les agents lancés
 * en arrière-plan. Chaque agent est une carte, avec sa mascotte en pixels, qui passe de colonne en colonne :
 * en file, au travail, attend ton accord, terminé.
 */

const PANE = 'atelier-agents'
const TITLE = 'Atelier des agents'

// Changer l'étiquette quand la forme d'une valeur change : elle écarte ce qu'une version précédente a gardé.
const activity = atom({ plugin: 'atelier-agents', key: 'activity' } as const, {}, { shape: 'activity-2' })
const cards = atom({ plugin: 'atelier-agents', key: 'cards' } as const, [], { shape: 'cards-1' })
const tick = atom({ plugin: 'atelier-agents', key: 'tick' } as const, 0, { shape: 'tick-1' })
const IDLE: MainTurn = { status: 'idle', prompt: '', startedAt: 0, tokens: 0 }
const main = atom({ plugin: 'atelier-agents', key: 'main' } as const, IDLE, { shape: 'main-1' })

/** La carte de la conversation principale : son id, et celui de son activité. */
const MAIN = 'main'

/* ───────────────────────────── Palette ───────────────────────────── */

const PAGE = '#0e0e11'
const COLUMN = '#151519'
const CARD = '#1d1d23'
const CARD_GLOW = '#2b2540'
const TRACK = '#34343c'
const MUTED = '#8a8a96'
const FAINT = '#5c5c66'
const BRIGHT = '#f4f4f5'
const ADD = '#4ade80'
const DEL = '#f87171'

/** Couleur du corps et son ombre, par mascotte. */
const HUES: [string, string][] = [
  ['#4ade80', '#15803d'],
  ['#a78bfa', '#6d28d9'],
  ['#fb923c', '#c2410c'],
  ['#60a5fa', '#1d4ed8'],
  ['#f472b6', '#be185d'],
  ['#facc15', '#a16207'],
  ['#2dd4bf', '#0f766e'],
  ['#f87171', '#b91c1c'],
]
const FIRST_HUE: [string, string] = ['#4ade80', '#15803d']

/** Surnoms des mascottes, pris dans l'ordre d'apparition. */
const NICKS = ['Okoumé', 'Ivindo', 'Lopé', 'Mandji', 'Akanda', 'Nyanga', 'Loango', 'Moanda', 'Minkébé', 'Ogooué']

type Column = { key: Card['column']; title: string; icon: string; color: string }

const COLUMNS: Column[] = [
  { key: 'file', title: 'En file', icon: '○', color: '#a1a1aa' },
  { key: 'travail', title: 'Au travail', icon: '◉', color: '#f97316' },
  { key: 'accord', title: 'À valider', icon: '◎', color: '#60a5fa' },
  { key: 'fini', title: 'Terminé', icon: '✔', color: '#a78bfa' },
]
const FIRST_COLUMN: Column = { key: 'file', title: 'En file', icon: '○', color: '#a1a1aa' }

/** Couleur de l'étiquette d'un type d'agent. */
const TAG: Record<string, string> = {
  Explore: '#60a5fa',
  'general-purpose': '#a78bfa',
  Plan: '#facc15',
  fork: '#2dd4bf',
}

/** Nom court affiché pour un type d'agent. */
const TYPE_NAME: Record<string, string> = { 'general-purpose': 'Général', Explore: 'Explore', Plan: 'Plan', fork: 'Copie' }
const typeName = (type: string) => TYPE_NAME[type] ?? type

/** Combien de cartes terminées restent affichées. */
const KEEP_DONE = 8
/** Combien de temps une carte qui vient de changer de colonne reste allumée. */
const GLOW_MS = 2500

/* ───────────────────────────── Mascottes ─────────────────────────────
 * Dessins de 8 × 8 pixels : chaque caractère est un pixel, deux lignes de pixels font une ligne de terminal
 * (demi-blocs ▀ ▄). « . » transparent, « b » corps, « d » ombre, « k » noir, « w » blanc, « a » accessoire,
 * « r » rouge.
 */

const BODY = ['..bbbb..', '.bbbbbb.', 'bbkbbkbb', 'bbbbbbbb', 'dbbbbbbd', '.dd..dd.']
const EYES = 3

/** Accessoires, choisis par mascotte : antenne, lunettes, casquette, rien. */
const HATS: { top: string; head?: string; eyes?: string }[] = [
  { top: '....a...' },
  { top: '........', eyes: 'bkkkkkkb' },
  { top: '..aaaa..', head: 'aaaaaaa.' },
  { top: '........' },
]

const PIXEL: Record<string, (hue: [string, string]) => string | undefined> = {
  '.': () => undefined,
  b: hue => hue[0],
  d: hue => hue[1],
  k: () => '#111114',
  w: () => '#ffffff',
  a: () => '#fde047',
  r: () => '#ef4444',
}

/** Les 8 lignes de pixels d'une mascotte, selon son état et l'image de l'animation. */
const sprite = (card: Card, frame: number) => {
  const hat = HATS[card.rank % HATS.length] ?? { top: '........' }
  const rows = [hat.top, ...BODY]
  if (hat.head) rows[1] = hat.head
  if (card.status === 'failed') rows[EYES] = 'bbrbbrbb'
  else if (card.column === 'fini') rows[EYES] = 'bdkbbkdb'
  else if (card.column === 'accord') rows[EYES] = frame % 2 ? 'bwkbbwkb' : 'bkwbbkwb'
  else if (card.column === 'file' && frame % 7 === 0) rows[EYES] = 'bbbbbbbb'
  else if (card.column === 'travail') rows[EYES] = frame % 4 < 2 ? 'bbbkbbkb' : 'bkbbkbbb'
  if (hat.eyes && card.status !== 'failed') rows[EYES] = hat.eyes
  // Au travail, la mascotte sautille d'un pixel.
  const isUp = card.column === 'travail' && frame % 2 === 1

  return isUp ? [...rows.slice(1), '........', '........'].slice(0, 8) : [...rows, '........'].slice(0, 8)
}

/** Petite tête de 6 × 4 pixels pour la liste des agents. */
const mini = (card: Card, frame: number) => {
  const eyes =
    card.status === 'failed'
      ? 'brbbrb'
      : card.column === 'fini'
        ? 'bdbbdb'
        : card.column === 'file' && frame % 7 === 0
          ? 'bbbbbb'
          : 'bkbbkb'

  return ['.bbbb.', eyes, 'bbbbbb', '.d..d.']
}

/* ───────────────────────────── Outils ───────────────────────────── */

const cut = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (max <= 0) return ''

  return flat.length > max ? `${flat.slice(0, Math.max(1, max - 1))}…` : flat
}

const pad = (text: string, width: number) => (text.length >= width ? text : text + ' '.repeat(width - text.length))

const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

const lineCount = (text: unknown) => (typeof text === 'string' && text.length > 0 ? text.split('\n').length : 0)

/** Ce qu'un appel d'outil touche, en quelques mots. */
const detailOf = (tool: string, args: Record<string, unknown>) => {
  const text = (key: string) => (typeof args[key] === 'string' ? (args[key] as string) : '')
  if (text('file_path')) return fileName(text('file_path'))
  if (text('notebook_path')) return fileName(text('notebook_path'))
  if (text('command')) return text('command')
  if (text('pattern')) return text('pattern')
  if (text('url')) return text('url').replace(/^https?:\/\//, '')
  if (text('query')) return text('query')
  if (text('description')) return text('description')

  return tool
}

/** Lignes ajoutées et retirées par un appel qui modifie un fichier. */
type Diff = { added: number; removed: number }

const diffOf = (tool: string, args: Record<string, unknown>): Diff => {
  if (tool === 'Edit') return { added: lineCount(args.new_string), removed: lineCount(args.old_string) }
  if (tool === 'Write') return { added: lineCount(args.content), removed: 0 }
  if (tool === 'NotebookEdit') return { added: lineCount(args.new_source), removed: 0 }
  if (tool === 'MultiEdit' && Array.isArray(args.edits)) {
    return (args.edits as Record<string, unknown>[]).reduce<Diff>(
      (sum, edit) => ({
        added: sum.added + lineCount(edit.new_string),
        removed: sum.removed + lineCount(edit.old_string),
      }),
      { added: 0, removed: 0 },
    )
  }

  return { added: 0, removed: 0 }
}

const VERB: Record<string, string> = {
  Read: 'Lit',
  Edit: 'Modifie',
  MultiEdit: 'Modifie',
  Write: 'Écrit',
  NotebookEdit: 'Modifie',
  Bash: 'Lance',
  PowerShell: 'Lance',
  Grep: 'Cherche',
  Glob: 'Cherche',
  WebFetch: 'Lit',
  WebSearch: 'Cherche',
  Agent: 'Délègue',
  Skill: 'Utilise',
}

const columnOf = (status: string, act?: Activity): Card['column'] => {
  if (status === 'completed' || status === 'failed' || status === 'killed') return 'fini'
  if (act?.isAsking || status === 'waiting') return 'accord'
  if (status === 'pending' || !act) return 'file'

  return 'travail'
}

const since = (now: number, start: number) => {
  const s = Math.max(0, Math.round((now - start) / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)

  return m < 60 ? `${m} min ${String(s % 60).padStart(2, '0')}` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

const tokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)} k` : `${n}`)

const doingOf = (card: Card, act?: Activity) => {
  if (card.column === 'fini') {
    if (card.status === 'failed') return 'A échoué'
    if (card.status === 'killed') return 'Arrêté'
    const steps = act?.calls ?? 0

    return `Fini en ${steps} étape${steps > 1 ? 's' : ''}`
  }
  if (!act) return 'Se prépare…'
  if (act.isAsking) return `Veut ${act.detail}`

  return `${VERB[act.tool] ?? act.tool} ${act.detail}`
}

const hueOf = (card: Card) => HUES[card.rank % HUES.length] ?? FIRST_HUE
const columnInfo = (card: Card) => COLUMNS.find(one => one.key === card.column) ?? FIRST_COLUMN

/* ───────────────────────────── Données ───────────────────────────── */

/** Relit la liste des agents et range chaque carte dans sa colonne. */
async function sync($: EngineInterface) {
  const [list, acts, now, turn] = await Promise.all([$.agent.list(), read($, activity), $.clock.now(), read($, main)])
  await update($, cards, old => {
    const known = new Map(old.map(card => [card.id, card]))
    let rank = old.reduce((max, card) => Math.max(max, card.rank + 1), 0)
    const next: Card[] = []
    // La conversation principale a toujours sa carte, en tête : au travail pendant un tour, à valider quand elle
    // attend ton accord, terminée entre deux demandes.
    {
      const prev = known.get(MAIN)
      const act = acts[MAIN]
      const column: Card['column'] =
        turn.status === 'busy' ? (act?.isAsking ? 'accord' : 'travail') : turn.status === 'idle' ? 'file' : 'fini'
      const status = turn.status === 'busy' ? 'running' : turn.status === 'idle' ? 'pending' : turn.status === 'done' ? 'completed' : turn.status
      next.push({
        id: MAIN,
        nick: 'Claude',
        rank: -1,
        description: turn.prompt || 'Conversation principale',
        type: 'principal',
        status,
        label: '',
        startTime: turn.startedAt || now,
        tokenCount: turn.tokens,
        column,
        movedAt: prev && prev.column === column ? prev.movedAt : now,
        endedAt: column === 'fini' ? (turn.endedAt ?? now) : undefined,
      })
      known.delete(MAIN)
    }
    for (const agent of list) {
      if (agent.kind !== 'local_agent') continue
      const prev = known.get(agent.id)
      const column = columnOf(agent.status, acts[agent.id])
      const isEnded = column === 'fini'
      const nick = agent.name && !/^[a-f0-9-]{8,}$/i.test(agent.name) ? agent.name : undefined
      next.push({
        id: agent.id,
        nick: prev?.nick ?? nick ?? NICKS[rank % NICKS.length] ?? `Agent ${rank + 1}`,
        rank: prev?.rank ?? rank++,
        description: agent.description,
        type: agent.type,
        status: agent.status,
        label: agent.label,
        startTime: agent.startTime,
        tokenCount: agent.tokenCount,
        column,
        movedAt: prev && prev.column === column ? prev.movedAt : now,
        endedAt: isEnded ? (prev?.endedAt ?? now) : undefined,
      })
      known.delete(agent.id)
    }
    // Un agent que la liste ne donne plus reste affiché comme terminé.
    for (const gone of known.values()) {
      if (gone.id === MAIN) continue
      next.push(gone.column === 'fini' ? gone : { ...gone, column: 'fini', movedAt: now, endedAt: now })
    }
    const done = next
      .filter(card => card.column === 'fini' && card.id !== MAIN)
      .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
      .slice(0, KEEP_DONE)

    const mainCard = next.filter(card => card.id === MAIN && card.column === 'fini')

    return [...next.filter(card => card.column !== 'fini'), ...mainCard, ...done]
  })
  await update($, tick, n => n + 1)
  await showStatus($)
  await push($)
}

/* ───────────────────────────── Navigateur ─────────────────────────────
 * Un petit serveur local (server/serveur.mjs) sert la page web/index.html et lui pousse l'état du tableau.
 * Il vit tant que le mod est chargé : une fin de session ou un rechargement l'arrête.
 */

type Child = Awaited<ReturnType<EngineInterface['process']['open']>>['token']

let hub: { token: Child; port: number; key: string } | undefined
let sentAt = 0
let starting: Promise<number | undefined> | undefined
let lastSent = ''
let project = ''

/** Navigateurs Chromium qui savent ouvrir une fenêtre d'application (--app), par système. */
const BROWSERS: Record<'windows' | 'macos' | 'linux', string[]> = {
  windows: [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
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

/** Démarre le serveur s'il ne tourne pas encore et donne son port. */
async function ensureServer($: EngineInterface): Promise<number | undefined> {
  if (hub) return hub.port
  starting ??= (async () => {
    const env = await $.process.hookEnv()
    const root = env.CLAUDE_PLUGIN_ROOT
    if (!root) return undefined
    const journal = `${env.CLAUDE_PLUGIN_DATA ?? root}/journal-${project || 'session'}.txt`
    const { token } = await $.process.open({ argv: ['node', `${root}/server/serveur.mjs`, journal] })
    let seen = ''
    for (let i = 0; i < 20; i++) {
      const piece = await $.process.read({ token })
      if ('exit' in piece) return undefined
      if ('text' in piece) seen += piece.text
      const match = /PORT (\d+) TOKEN (\w+)/.exec(seen)
      if (match) {
        hub = { token, port: Number(match[1]), key: match[2] ?? '' }
        lastSent = ''

        return hub.port
      }
      if (/ERREUR/.test(seen)) return undefined
    }

    return undefined
  })().finally(() => {
    starting = undefined
  })

  return starting
}

/** Démarre le serveur si besoin et lui demande d'ouvrir la fenêtre, s'il n'y en a aucune d'ouverte. */
async function autoOpen($: EngineInterface) {
  try {
    const port = await ensureServer($)
    if (!port || !hub) return
    await push($)
    await $.process.send({ token: hub.token, text: 'autoopen\n' })
  } catch {
    // Sans Node.js, pas de fenêtre automatique : /atelier terminal reste là.
  }
}

/** Envoie l'état du tableau à la page, seulement quand il a changé. */
async function push($: EngineInterface) {
  if (!hub) return
  const [list, acts, now] = await Promise.all([read($, cards), read($, activity), $.clock.now()])
  const body = JSON.stringify({ project, cards: list, acts })
  // Sans changement, un simple battement toutes les 5 s : le serveur sait que sa session vit encore.
  const same = body === lastSent
  if (same && now - sentAt < 5000) return
  lastSent = body
  sentAt = now
  try {
    await $.process.send({ token: hub.token, text: same ? 'ping\n' : `${JSON.stringify({ project, cards: list, acts, now })}\n` })
  } catch {
    hub = undefined
  }
}

/** Ouvre la page dans une petite fenêtre de navigateur sans barre d'adresse, sur Windows, macOS ou Linux. */
async function openWindow($: EngineInterface, port: number) {
  const url = `http://127.0.0.1:${port}/?s=${hub?.key ?? ''}`
  const [env, info] = await Promise.all([$.process.hookEnv(), $.session.info()])
  const os = info.platform === 'macos' ? 'macos' : info.platform === 'windows' ? 'windows' : 'linux'
  // Un profil par session (par port) : sinon le navigateur renvoie l'ouverture à la fenêtre d'une autre session.
  const profile = `${env.CLAUDE_PLUGIN_DATA ?? env.CLAUDE_PLUGIN_ROOT ?? '.'}/navigateur-${port}`
  const flags = [`--app=${url}`, '--window-size=1320,820', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required']
  for (const exe of BROWSERS[os]) {
    if (!(await $.fs.exists(exe))) continue
    await detach($, os, [exe, ...flags])

    return url
  }
  // Pas de navigateur Chromium trouvé : le navigateur par défaut, dans un onglet.
  await detach($, os, os === 'windows' ? [url] : [os === 'macos' ? 'open' : 'xdg-open', url])

  return url
}

/** Lance un programme sans attendre qu'il se ferme. */
async function detach($: EngineInterface, os: 'windows' | 'macos' | 'linux', argv: string[]) {
  const run = os === 'windows' ? ['cmd', '/c', 'start', '', ...argv] : ['sh', '-c', '"$0" "$@" >/dev/null 2>&1 &', ...argv]
  try {
    await $.process.run(run, { timeoutMs: 15000 })
  } catch {
    // La fenêtre ne s'ouvre pas : l'adresse reste affichée dans la réponse de /atelier.
  }
}

/** Résumé dans la ligne d'état, visible même quand le panneau est fermé. */
async function showStatus($: EngineInterface) {
  // La ligne d'état ne parle que des agents en arrière-plan : la conversation principale se voit déjà.
  const list = (await read($, cards)).filter(card => card.id !== MAIN)
  const working = list.filter(card => card.column === 'travail').length
  const asking = list.filter(card => card.column === 'accord').length
  const queued = list.filter(card => card.column === 'file').length
  if (working + asking + queued === 0) {
    await $.ui.status(undefined)

    return
  }
  const parts = [
    working ? `${working} au travail` : '',
    asking ? `${asking} attend${asking > 1 ? 'ent' : ''} ton accord` : '',
    queued ? `${queued} en file` : '',
  ].filter(Boolean)
  await $.ui.status(`(•ᴗ•) Agents : ${parts.join(' · ')} — /atelier`)
}

/** Carte fictive pour la mascotte de l'écran vide. */
const EMPTY: Card = {
  id: 'vide',
  nick: '',
  rank: 0,
  description: '',
  type: '',
  status: 'running',
  label: '',
  startTime: 0,
  tokenCount: 0,
  column: 'travail',
  movedAt: 0,
}

/* ───────────────────────────── Moteur ───────────────────────────── */

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    project = e.cwd.split(/[\\/]/).filter(Boolean).pop() ?? ''
    await $.command.register({
      name: 'atelier',
      description: 'Ouvre le tableau animé des agents (il s’ouvre aussi tout seul au lancement d’un agent ; « /atelier auto off » pour l’éviter)',
    })
    $.clock.every(500, () => sync($))

    return next(e)
  })

  on('command.run', { command: 'atelier' }, async ($, e) => {
    await sync($)
    // « /atelier auto off » : ne plus ouvrir la fenêtre toute seule ; « /atelier auto on » : à nouveau.
    const auto = /^\s*auto\s+(on|off|oui|non)\b/i.exec(e.args)
    if (auto) {
      const isOn = /on|oui/i.test(auto[1] ?? '')
      const port = await ensureServer($).catch(() => undefined)
      if (port && hub) await $.process.send({ token: hub.token, text: `pref ouvrir ${isOn ? 'auto' : 'off'}\n` }).catch(() => undefined)

      return { text: isOn ? "L'Atelier s'ouvrira tout seul dès qu'un agent est lancé." : "L'Atelier ne s'ouvrira plus tout seul. Tape /atelier pour l'ouvrir." }
    }
    if (!/terminal|c[oô]t[eé]|side|dock/i.test(e.args)) {
      // Sans Node.js, pas de serveur : on retombe sur le panneau du terminal.
      const port = await ensureServer($).catch(() => undefined)
      if (port) {
        await push($)
        const url = await openWindow($, port)

        return { text: `Atelier des agents ouvert dans le navigateur (${url}). « /atelier terminal » pour le panneau.` }
      }
    }
    const isSide = /c[oô]t[eé]|side|dock/i.test(e.args)
    const isFull = e.presentation.isFullscreen && !isSide
    const opened = await $.ui.open({
      id: PANE,
      title: TITLE,
      backgroundColor: PAGE,
      columns: 64,
      rows: 26,
      ...(isFull ? { placement: 'full' as const, focus: true as const } : {}),
    })
    if (!opened.isPlaced) return { text: `Le panneau n'a pas pu s'afficher (${e.presentation.columns} colonnes).` }

    return {
      text: isFull
        ? 'Atelier des agents ouvert en grand. Échap pour revenir à la discussion.'
        : 'Atelier des agents ouvert.',
    }
  })

  // La conversation principale commence un tour : sa carte passe au travail, avec ta demande pour titre.
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      const now = await $.clock.now()
      const prompt = e.text.replace(/\s+/g, ' ').trim()
      const turn = await read($, main)
      const isNew = prompt.length > 0 || turn.status !== 'busy'
      await update($, main, (old): MainTurn => ({
        ...old,
        status: 'busy',
        prompt: prompt ? cut(prompt, 90) : old.prompt,
        startedAt: isNew ? now : old.startedAt,
        endedAt: undefined,
      }))
      if (isNew) await update($, activity, all => {
        const { [MAIN]: _old, ...rest } = all

        return rest
      })
      void sync($)
    }

    return next(e)
  })

  // Le tour finit : la carte passe dans Terminé jusqu'à ta prochaine demande.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined) {
      const now = await $.clock.now()
      const usage = e.usage
      const used = usage ? usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens + usage.output_tokens : 0
      await update($, main, (old): MainTurn => ({
        ...old,
        status: e.isAborted ? 'killed' : e.reason === 'error' || e.reason === 'refusal' ? 'failed' : 'done',
        endedAt: now,
        tokens: used || old.tokens,
      }))
      await update($, activity, all => (all[MAIN]?.isAsking ? { ...all, [MAIN]: { ...all[MAIN], isAsking: false } } : all))
      void sync($)
    }

    return result
  })

  // Un nouvel agent : on relit la liste tout de suite.
  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.agentId) {
      void sync($)
      // Plus besoin de /atelier : le tableau s'ouvre de lui-même dès qu'un agent est lancé.
      void autoOpen($)
    }

    return started
  })

  // Chaque appel d'outil d'un agent devient son activité du moment.
  on('tool.call', async ($, e, next) => {
    const id = e.agentId ?? MAIN
    const args = e as unknown as Record<string, unknown>
    const diff = diffOf(e.tool, args)
    await update($, activity, all => {
      const prev = all[id]

      return {
        ...all,
        [id]: {
          tool: e.tool,
          detail: detailOf(e.tool, args),
          isAsking: false,
          calls: (prev?.calls ?? 0) + 1,
          added: (prev?.added ?? 0) + diff.added,
          removed: (prev?.removed ?? 0) + diff.removed,
        },
      }
    })

    return next(e)
  })

  // Quand le moteur va demander la permission, la carte passe dans « Attend ton accord ».
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    const id = e.agentId ?? MAIN
    if (id && verdict.decision === 'ask') {
      await update($, activity, all => (all[id] ? { ...all, [id]: { ...all[id], isAsking: true } } : all))
      await sync($)
    }

    return verdict
  })

  // L'appel est accordé et part : l'agent se remet au travail.
  on('tool.run', async ($, e, next) => {
    const id = e.agentId ?? MAIN
    if (id) {
      await update($, activity, all => (all[id]?.isAsking ? { ...all, [id]: { ...all[id], isAsking: false } } : all))
    }

    return next(e)
  })

  /* ───────────────────────────── Dessin ───────────────────────────── */

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const [list, acts, frame, now] = await Promise.all([read($, cards), read($, activity), read($, tick), $.clock.now()])
    const width = e.props.bodyColumns ?? e.viewport?.columns ?? 120
    const hasSidebar = width >= 150
    const sideWidth = hasSidebar ? 28 : 0
    const isGrid = width >= 76
    const boardWidth = width - sideWidth - (hasSidebar ? 1 : 0)
    const colWidth = isGrid ? Math.floor((boardWidth - 3) / COLUMNS.length) : boardWidth
    const working = list.filter(card => card.column === 'travail').length
    const asking = list.filter(card => card.column === 'accord').length
    const live = list.filter(card => card.column !== 'fini').length

    /** Dessine des lignes de pixels en demi-blocs, deux lignes de pixels par ligne de terminal. */
    const pixels = (rows: string[], hue: [string, string], ground: string) => {
      const lines = []
      for (let r = 0; r < rows.length; r += 2) {
        const top = rows[r] ?? ''
        const bottom = rows[r + 1] ?? ''
        const cells = Array.from({ length: Math.max(top.length, bottom.length) }, (_, c) => {
          const up = PIXEL[top[c] ?? '.']?.(hue)
          const down = PIXEL[bottom[c] ?? '.']?.(hue)
          if (up && down) return { char: '▀', fg: up, bg: down }
          if (up) return { char: '▀', fg: up, bg: ground }
          if (down) return { char: '▄', fg: down, bg: ground }

          return { char: ' ', fg: undefined, bg: ground }
        })
        lines.push(
          <Text key={`p${r}`}>
            {cells.map((cell, i) => (
              <Text key={`c${i}`} color={cell.fg} backgroundColor={cell.bg}>
                {cell.char}
              </Text>
            ))}
          </Text>,
        )
      }

      return <Box flexDirection="column">{lines}</Box>
    }

    /** Barre de progression : un trait qui glisse au travail, pleine et qui pulse quand l'agent attend. */
    const bar = (card: Card, size: number, color: string, ground: string) => {
      if (size < 4) return null
      if (card.column === 'accord') {
        return (
          <Text color={frame % 2 ? color : '#93c5fd'} backgroundColor={ground}>
            {'━'.repeat(size)}
          </Text>
        )
      }
      const seg = Math.max(3, Math.floor(size / 3))
      const start = ((frame * 2) % (size + seg)) - seg
      const before = Math.max(0, Math.min(size, start))
      const lit = Math.max(0, Math.min(size, start + seg) - before)

      return (
        <Text backgroundColor={ground}>
          <Text color={TRACK}>{'─'.repeat(before)}</Text>
          <Text color={color}>{'━'.repeat(lit)}</Text>
          <Text color={TRACK}>{'─'.repeat(size - before - lit)}</Text>
        </Text>
      )
    }

    const renderCard = (card: Card, cardWidth: number) => {
      const act = acts[card.id]
      const hue = hueOf(card)
      const col = columnInfo(card)
      const isGlowing = now - card.movedAt < GLOW_MS
      const ground = isGlowing ? CARD_GLOW : CARD
      const isActive = card.column === 'travail' || card.column === 'accord'
      const hasMascot = isActive && cardWidth >= 26
      const inner = cardWidth - 2
      const textWidth = hasMascot ? inner - 9 : inner
      const ref = `AG-${String(card.rank + 1).padStart(2, '0')}`
      const diff = act && (act.added || act.removed) ? `+${act.added} −${act.removed}` : ''
      const tagColor = TAG[card.type] ?? hue[0]
      const type = cut(typeName(card.type), 12)
      const elapsed = since(card.endedAt ?? now, card.startTime)
      const meta = hasMascot ? elapsed : `${elapsed} · ${tokens(card.tokenCount)} jetons`

      return (
        <Box key={card.id} flexDirection="column" backgroundColor={ground} paddingX={1} width={cardWidth}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text backgroundColor={ground}>
              <Text color={col.color}>{col.icon}</Text>
              <Text color={MUTED}> {ref}</Text>
              <Text color={hue[0]}> {cut(card.nick, Math.max(3, inner - ref.length - diff.length - 4))}</Text>
            </Text>
            <Text backgroundColor={ground}>
              <Text color={ADD}>{diff ? `+${act?.added ?? 0}` : ''}</Text>
              <Text color={DEL}>{diff ? ` −${act?.removed ?? 0}` : ''}</Text>
            </Text>
          </Box>
          <Box flexDirection="row" justifyContent="space-between">
            <Box flexDirection="column" width={textWidth}>
              <Text bold color={card.column === 'fini' ? MUTED : BRIGHT} backgroundColor={ground}>
                {pad(cut(card.description || card.type, textWidth), textWidth)}
              </Text>
              <Text color={card.column === 'accord' ? '#93c5fd' : MUTED} backgroundColor={ground}>
                {pad(cut(doingOf(card, act), textWidth), textWidth)}
              </Text>
              {isActive ? bar(card, textWidth, col.color, ground) : null}
              <Text backgroundColor={ground}>
                <Text color={tagColor}>●</Text>
                <Text color={MUTED}> {type}</Text>
                <Text color={FAINT}> {cut(meta, Math.max(0, textWidth - type.length - 3))}</Text>
              </Text>
            </Box>
            {hasMascot ? pixels(sprite(card, frame), hue, ground) : null}
          </Box>
        </Box>
      )
    }

    const renderColumn = (col: Column) => {
      const here = list.filter(card => card.column === col.key)
      if (!isGrid && here.length === 0) return null

      return (
        <Box key={col.key} flexDirection="column" width={colWidth} backgroundColor={COLUMN} paddingY={1} gap={1}>
          <Box flexDirection="row" justifyContent="space-between" paddingX={1}>
            <Text backgroundColor={COLUMN}>
              <Text color={col.color}>{col.icon}</Text>
              <Text bold color="#e4e4e7">
                {' '}
                {cut(col.title, colWidth - 10)}
              </Text>
              <Text color={FAINT}> {here.length}</Text>
            </Text>
            <Text color={FAINT} backgroundColor={COLUMN}>
              ···
            </Text>
          </Box>
          {here.length === 0 && (
            <Box paddingX={1}>
              <Text color={FAINT} backgroundColor={COLUMN}>
                Rien ici
              </Text>
            </Box>
          )}
          {here.map(card => (
            <Box key={card.id} paddingX={1}>
              {renderCard(card, colWidth - 2)}
            </Box>
          ))}
        </Box>
      )
    }

    const sidebar = (
      <Box flexDirection="column" width={sideWidth} gap={1}>
        <Text color={FAINT} bold>
          AGENTS
        </Text>
        {list.length === 0 && <Text color={FAINT}>Personne pour l'instant.</Text>}
        {list.map(card => {
          const col = columnInfo(card)

          return (
            <Box key={card.id} flexDirection="row" gap={1}>
              {pixels(mini(card, frame), hueOf(card), PAGE)}
              <Box flexDirection="column" width={sideWidth - 7}>
                <Text>
                  <Text bold color={BRIGHT}>
                    {cut(card.nick, 12)}
                  </Text>
                  <Text color={col.color}> {col.icon}</Text>
                  <Text color={FAINT}> {cut(typeName(card.type), sideWidth - 22)}</Text>
                </Text>
                <Text color={MUTED}>{cut(doingOf(card, acts[card.id]), sideWidth - 7)}</Text>
              </Box>
            </Box>
          )
        })}
      </Box>
    )

    const meterSize = Math.min(Math.max(live, 5), 10)
    const meter = Array.from({ length: meterSize }, (_, i) =>
      i < working ? '#f97316' : i < working + asking ? '#60a5fa' : i < live ? '#a1a1aa' : TRACK,
    )

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text>
            <Text color="#4ade80">◆</Text>
            <Text bold color={BRIGHT}>
              {' '}
              Atelier
            </Text>
            <Text color={FAINT}> · Tableau</Text>
          </Text>
          <Text>
            {meter.map((color, i) => (
              <Text key={`m${i}`} color={color}>
                ▮
              </Text>
            ))}
            <Text color={MUTED}>
              {' '}
              {working} sur {live} au travail
            </Text>
            {asking ? <Text color="#60a5fa"> · {asking} à valider</Text> : null}
          </Text>
        </Box>

        {list.length === 0 && (
          <Box flexDirection="row" gap={2} paddingY={1}>
            {pixels(sprite({ ...EMPTY, rank: Math.floor(frame / 8) % 4 }, frame), HUES[Math.floor(frame / 8) % HUES.length] ?? FIRST_HUE, PAGE)}
            <Box flexDirection="column" justifyContent="center">
              <Text bold color={BRIGHT}>
                Aucun agent en arrière-plan pour l'instant.
              </Text>
              <Text color={MUTED}>Dès que Claude en lance un, sa carte apparaît ici avec sa mascotte.</Text>
            </Box>
          </Box>
        )}

        {list.length > 0 && (
          <Box flexDirection="row" gap={1} overflowY="scroll">
            {hasSidebar ? sidebar : null}
            <Box flexDirection={isGrid ? 'row' : 'column'} gap={1}>
              {COLUMNS.map(renderColumn)}
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}

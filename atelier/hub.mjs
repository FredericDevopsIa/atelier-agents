// Le hub : un seul serveur local, alimenté par les hooks de chaque agent de code (Claude, Codex, Gemini,
// OpenCode, ou tout autre qui envoie les mêmes événements). Il tient un tableau par session et le pousse
// à la page en direct (SSE). Il n'écoute que 127.0.0.1 et ne garde rien sur le disque, sauf les réglages.
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { DATA, PORT, VERSION, openWindow, pagePath } from './common.mjs'

const LABEL = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', opencode: 'OpenCode' }
const NICKS = ['Okoumé', 'Ivindo', 'Lopé', 'Mandji', 'Akanda', 'Nyanga', 'Loango', 'Moanda', 'Minkébé', 'Ogooué']
const MAX_SESSIONS = 12
const ENDED_KEEP_MS = 2 * 60 * 1000
const IDLE_KEEP_MS = 6 * 60 * 60 * 1000
const QUIT_AFTER_MS = 8 * 60 * 60 * 1000
const REOPEN_AFTER_MS = 10 * 60 * 1000

/** Chaque agent nomme ses événements à sa façon : on les ramène tous au même vocabulaire. */
const EVENT = {
  BeforeAgent: 'UserPromptSubmit',
  AfterAgent: 'Stop',
  BeforeTool: 'PreToolUse',
  AfterTool: 'PostToolUse',
  PostToolUseFailure: 'PostToolUse',
}

/** Les outils de chaque agent, ramenés aux noms que la page sait dire (« Lit », « Modifie », « Lance »…). */
const TOOL = {
  read: 'Read', read_file: 'Read', read_many_files: 'Read', view: 'Read', list: 'Read', ls: 'Read', list_directory: 'Read',
  edit: 'Edit', multiedit: 'Edit', replace: 'Edit', apply_patch: 'Edit', patch: 'Edit', str_replace_based_edit_tool: 'Edit',
  write: 'Write', write_file: 'Write', create_file: 'Write', notebookedit: 'Edit',
  bash: 'Bash', shell: 'Bash', local_shell: 'Bash', exec_command: 'Bash', run_shell_command: 'Bash', container_exec: 'Bash',
  powershell: 'PowerShell',
  grep: 'Grep', search_file_content: 'Grep', rg: 'Grep', codesearch: 'Grep',
  glob: 'Glob', find: 'Glob', find_files: 'Glob',
  webfetch: 'WebFetch', web_fetch: 'WebFetch', fetch: 'WebFetch',
  websearch: 'WebSearch', web_search: 'WebSearch', google_web_search: 'WebSearch',
  task: 'Agent', agent: 'Agent', spawn_agent: 'Agent',
  todowrite: 'TodoWrite', todoread: 'TodoWrite', update_plan: 'TodoWrite', write_todos: 'TodoWrite',
  skill: 'Skill',
}

const cut = (value, size) => {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim()

  return flat.length > size ? `${flat.slice(0, size - 1)}…` : flat
}
const fileName = path => basename(String(path).replace(/\\/g, '/'))

function toolOf(name) {
  const raw = String(name ?? '')
  if (/^mcp__/.test(raw) || /^mcp_/.test(raw)) return { tool: 'Skill', mcp: raw.split(/__|_/).slice(-1)[0] ?? raw }

  return { tool: TOOL[raw.toLowerCase()] ?? raw }
}

/** Ce que l'outil touche : le fichier, la commande, le motif cherché, l'adresse… */
function detailOf(input) {
  if (typeof input === 'string') {
    const file = /\*\*\* (?:Update|Add|Delete) File: (.+)/.exec(input)

    return file ? fileName(file[1]) : cut(input, 60)
  }
  const i = input ?? {}
  const file = i.file_path ?? i.filePath ?? i.path ?? i.absolute_path ?? i.notebook_path ?? i.target_file
  if (typeof file === 'string' && file) return fileName(file)
  let command = i.command ?? i.cmd
  if (Array.isArray(command)) command = /^(ba|z)?sh$|powershell|pwsh|cmd/.test(command[0] ?? '') ? command.at(-1) : command.join(' ')
  if (typeof command === 'string' && command) {
    const patch = /\*\*\* (?:Update|Add|Delete) File: (.+)/.exec(command)

    return patch ? fileName(patch[1]) : cut(command, 60)
  }
  if (typeof i.input === 'string') return detailOf(i.input)
  if (typeof i.patch === 'string') return detailOf(i.patch)
  for (const key of ['pattern', 'query', 'url', 'description', 'prompt', 'subagent_type']) {
    if (typeof i[key] === 'string' && i[key]) return cut(i[key], 60)
  }

  return ''
}

const lineCount = text => (typeof text === 'string' && text ? text.split('\n').length : 0)

/** Lignes ajoutées et retirées par une modification de fichier, quel que soit l'agent. */
function linesOf(input) {
  if (typeof input === 'string' || typeof input?.input === 'string' || typeof input?.patch === 'string'
    || (typeof input?.command === 'string' && input.command.includes('*** Begin Patch'))) {
    const patch = typeof input === 'string' ? input : input.input ?? input.patch ?? input.command
    let added = 0
    let removed = 0
    for (const line of patch.split('\n')) {
      if (line.startsWith('+++') || line.startsWith('---')) continue
      if (line.startsWith('+')) added++
      else if (line.startsWith('-')) removed++
    }

    return [added, removed]
  }
  const i = input ?? {}
  if (Array.isArray(i.edits)) {
    return i.edits.reduce(([a, d], one) => [a + lineCount(one.new_string ?? one.newString), d + lineCount(one.old_string ?? one.oldString)], [0, 0])
  }
  const before = i.old_string ?? i.oldString
  const after = i.new_string ?? i.newString
  if (typeof before === 'string' || typeof after === 'string') return [lineCount(after), lineCount(before)]
  if (typeof i.content === 'string') return [lineCount(i.content), 0]

  return [0, 0]
}

export async function runHub() {
  await mkdir(DATA, { recursive: true }).catch(() => {})
  const PREFS = join(DATA, 'reglages.json')
  const ALLOWED = { theme: ['dark', 'light'], son: ['on', 'off'], ouvrir: ['auto', 'off'] }
  const readPrefs = async () => {
    const prefs = { theme: 'dark', son: 'on', ouvrir: 'auto' }
    try {
      const saved = JSON.parse(await readFile(PREFS, 'utf8'))
      for (const key of Object.keys(ALLOWED)) if (ALLOWED[key].includes(saved[key])) prefs[key] = saved[key]
    } catch {}

    return prefs
  }

  const sessions = new Map()
  const clients = new Set()
  let mainSeq = 0
  let agentSeq = 0
  let lastEventAt = Date.now()
  let lastOpenAt = 0
  let lastSent = ''

  const session = (agent, id, cwd) => {
    const key = `${agent}:${id || cwd || 'session'}`
    let s = sessions.get(key)
    if (!s) {
      s = {
        key, agent, cwd: cwd ?? '', project: cwd ? fileName(cwd) : '', rank: -(++mainSeq), status: 'idle', prompt: '',
        createdAt: Date.now(), startedAt: 0, endedAt: undefined, movedAt: Date.now(), lastAt: Date.now(),
        tool: '', detail: '', isAsking: false, calls: 0, added: 0, removed: 0, subs: new Map(), endedSession: 0,
      }
      sessions.set(key, s)
    }
    if (cwd && !s.cwd) {
      s.cwd = cwd
      s.project = fileName(cwd)
    }
    s.lastAt = Date.now()

    return s
  }
  const setStatus = (item, status) => {
    const column = col(status)
    if (col(item.status) !== column) item.movedAt = Date.now()
    item.status = status
  }
  const sub = (s, id, type) => {
    let a = s.subs.get(id)
    if (!a) {
      const rank = agentSeq++
      a = {
        id, rank, nick: NICKS[rank % NICKS.length], type: type || 'general-purpose', description: '', status: 'busy',
        startedAt: Date.now(), endedAt: undefined, movedAt: Date.now(), tool: '', detail: '', isAsking: false, calls: 0, added: 0, removed: 0,
      }
      s.subs.set(id, a)
    }
    if (type && a.type === 'general-purpose') a.type = type

    return a
  }

  /** Un événement d'un agent : on met à jour la carte de sa session, ou celle de son sous-agent. */
  function handle(agent, ev) {
    lastEventAt = Date.now()
    const name = EVENT[ev.hook_event_name] ?? ev.hook_event_name ?? ev.event ?? ''
    const s = session(agent, ev.session_id ?? ev.sessionId, ev.cwd)
    const target = ev.agent_id && name !== 'SubagentStart' && name !== 'SubagentStop' ? sub(s, ev.agent_id, ev.agent_type) : s
    const begin = () => {
      if (target === s && s.status !== 'busy' && s.status !== 'ask') {
        s.startedAt = Date.now()
        s.endedAt = undefined
        s.calls = 0
        s.added = 0
        s.removed = 0
      }
    }
    switch (name) {
      case 'SessionStart':
        break
      case 'UserPromptSubmit': {
        s.prompt = cut(ev.prompt, 160)
        s.startedAt = Date.now()
        s.endedAt = undefined
        Object.assign(s, { calls: 0, added: 0, removed: 0, tool: '', detail: '', isAsking: false })
        setStatus(s, 'busy')
        break
      }
      case 'PreToolUse': {
        begin()
        const { tool, mcp } = toolOf(ev.tool_name)
        Object.assign(target, { tool, detail: mcp ?? detailOf(ev.tool_input), isAsking: false })
        target.calls++
        setStatus(target, 'busy')
        if (tool === 'Agent' && target === s) {
          s.pendingTask = detailOf(ev.tool_input)
          maybeOpen()
        }
        break
      }
      case 'PermissionRequest': {
        begin()
        if (ev.tool_name) {
          const { tool, mcp } = toolOf(ev.tool_name)
          Object.assign(target, { tool, detail: mcp ?? detailOf(ev.tool_input) })
        }
        target.isAsking = true
        setStatus(target, 'ask')
        break
      }
      case 'Notification': {
        // Claude : « permission_prompt » ; Gemini : « ToolPermission ». Le reste (inactivité…) ne change rien.
        if (/permission/i.test(ev.notification_type ?? '')) {
          begin()
          const tool = ev.details?.toolName ?? ev.details?.tool_name ?? ev.details?.name
          if (tool) Object.assign(target, toolOf(tool), { detail: detailOf(ev.details) || cut(ev.message, 60) })
          target.isAsking = true
          setStatus(target, 'ask')
        }
        break
      }
      case 'PermissionDone':
      case 'PostToolUse': {
        if (name === 'PostToolUse') {
          const [added, removed] = linesOf(ev.tool_input)
          target.added += added
          target.removed += removed
        }
        target.isAsking = false
        if (target.status === 'ask') setStatus(target, 'busy')
        break
      }
      case 'SubagentStart': {
        const a = sub(s, ev.agent_id ?? `agent-${agentSeq}`, ev.agent_type)
        a.description = cut(ev.description ?? s.pendingTask ?? ev.agent_type ?? '', 160)
        s.pendingTask = undefined
        setStatus(a, 'busy')
        // Plus besoin de commande : le tableau s'ouvre de lui-même dès qu'un agent est lancé.
        maybeOpen()
        break
      }
      case 'SubagentStop': {
        const a = sub(s, ev.agent_id ?? '', ev.agent_type)
        a.endedAt = Date.now()
        a.isAsking = false
        setStatus(a, ev.error ? 'failed' : 'done')
        break
      }
      case 'Stop':
      case 'StopFailure':
        s.endedAt = Date.now()
        s.isAsking = false
        setStatus(s, name === 'StopFailure' ? 'failed' : 'done')
        break
      case 'Interrupt':
        s.endedAt = Date.now()
        s.isAsking = false
        setStatus(s, 'killed')
        break
      case 'SessionEnd':
        s.endedSession = Date.now()
        for (const a of s.subs.values()) if (a.status === 'busy' || a.status === 'ask') setStatus(a, 'killed')
        break
      default:
        break
    }
    schedule()
  }

  const col = status => (status === 'idle' ? 'file' : status === 'busy' ? 'travail' : status === 'ask' ? 'accord' : 'fini')
  const statusName = status => ({ idle: 'pending', busy: 'running', ask: 'running', done: 'completed', failed: 'failed', killed: 'killed' })[status] ?? 'pending'

  /** Le tableau que la page dessine : une carte par session (la couronne) et une par sous-agent. */
  function board() {
    const now = Date.now()
    for (const [key, s] of sessions) {
      if ((s.endedSession && now - s.endedSession > ENDED_KEEP_MS) || now - s.lastAt > IDLE_KEEP_MS) sessions.delete(key)
    }
    const list = [...sessions.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, MAX_SESSIONS)
    const cards = []
    const acts = {}
    for (const s of list) {
      const id = `s:${s.key}`
      cards.push({
        id, isMain: true, nick: LABEL[s.agent] ?? (s.agent.charAt(0).toUpperCase() + s.agent.slice(1)), rank: s.rank,
        description: s.prompt || 'Conversation principale', type: LABEL[s.agent] ? s.agent : 'autre', status: statusName(s.status), label: '',
        startTime: s.startedAt || s.createdAt, tokenCount: 0, column: col(s.status), movedAt: s.movedAt, endedAt: s.endedAt, ref: cut(s.project, 18),
      })
      acts[id] = { tool: s.tool, detail: s.detail, isAsking: s.isAsking, calls: s.calls, added: s.added, removed: s.removed }
      for (const a of s.subs.values()) {
        const aid = `a:${s.key}:${a.id}`
        cards.push({
          id: aid, nick: a.nick, rank: a.rank, description: a.description || a.type, type: a.type, status: statusName(a.status), label: '',
          startTime: a.startedAt, tokenCount: 0, column: col(a.status), movedAt: a.movedAt, endedAt: a.endedAt,
        })
        acts[aid] = { tool: a.tool, detail: a.detail, isAsking: a.isAsking, calls: a.calls, added: a.added, removed: a.removed }
      }
    }
    const projects = [...new Set(list.map(s => s.project).filter(Boolean))]
    const project = projects.length === 1 ? projects[0] : projects.length ? `${projects.length} projets` : 'Tous les agents'

    return { project, cards, acts }
  }

  let timer
  function schedule() {
    if (timer) return
    timer = setTimeout(() => {
      timer = undefined
      const body = JSON.stringify(board())
      if (body === lastSent) return
      lastSent = body
      const line = `data: ${JSON.stringify({ ...JSON.parse(body), now: Date.now() })}\n\n`
      for (const res of clients) res.write(line)
    }, 120)
  }

  async function maybeOpen() {
    if (clients.size || Date.now() - lastOpenAt < REOPEN_AFTER_MS) return
    if ((await readPrefs()).ouvrir === 'off') return
    lastOpenAt = Date.now()
    openWindow()
  }

  const readBody = req => new Promise(done => {
    let text = ''
    req.setEncoding('utf8')
    req.on('data', chunk => {
      text += chunk
      if (text.length > 2_000_000) req.destroy()
    })
    req.on('end', () => done(text))
    req.on('error', () => done(''))
  })

  const server = createServer(async (req, res) => {
    // Refuse les requêtes qui ne visent pas 127.0.0.1 ou localhost (protection contre le DNS rebinding).
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(req.headers.host ?? '')) return res.writeHead(403).end()
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    // Les écritures exigent un en-tête que les autres sites ne peuvent pas envoyer sans autorisation.
    const isTrusted = req.headers['x-atelier'] === '1'
    const json = (code, value) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value))

    if (url.pathname === '/whoami') return json(200, { app: 'atelier-hub', version: VERSION, pid: process.pid, sessions: sessions.size })
    if ((url.pathname === '/hook' || url.pathname === '/api/event') && req.method === 'POST') {
      if (!isTrusted) return res.writeHead(403).end()
      try {
        const event = JSON.parse((await readBody(req)) || '{}')
        const agent = String(url.searchParams.get('agent') ?? event.agent ?? 'autre').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'autre'
        handle(agent, event)
      } catch {}

      return json(200, {})
    }
    if (url.pathname === '/prefs') {
      const prefs = await readPrefs()
      const key = url.searchParams.get('k')
      const value = url.searchParams.get('v')
      if (req.method === 'POST' && isTrusted && Object.hasOwn(ALLOWED, key) && ALLOWED[key].includes(value)) {
        prefs[key] = value
        await writeFile(PREFS, JSON.stringify(prefs)).catch(() => {})
      }

      return json(200, prefs)
    }
    if (url.pathname === '/quit' && req.method === 'POST' && isTrusted) {
      json(200, {})
      setTimeout(() => process.exit(0), 50)

      return
    }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' })
      res.write(`data: ${JSON.stringify({ ...board(), now: Date.now() })}\n\n`)
      clients.add(res)
      const ping = setInterval(() => res.write(': ping\n\n'), 15000)
      req.on('close', () => {
        clearInterval(ping)
        clients.delete(res)
      })

      return
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      try {
        const page = await readFile(pagePath())
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page)
      } catch {
        res.writeHead(500).end('Page introuvable')
      }

      return
    }
    if (url.pathname === '/gsap.min.js') {
      try {
        const code = await readFile(join(dirname(pagePath()), 'gsap.min.js'))
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'max-age=86400' }).end(code)
      } catch {
        res.writeHead(404).end()
      }

      return
    }
    res.writeHead(url.pathname === '/favicon.ico' ? 204 : 404).end()
  })

  server.on('error', error => {
    // Un autre hub tient déjà le port : on le laisse faire.
    process.exit(error.code === 'EADDRINUSE' ? 0 : 1)
  })
  server.listen(PORT, '127.0.0.1')

  // Nettoyage des vieilles sessions, et arrêt au bout de 8 h sans aucune activité ni fenêtre ouverte.
  setInterval(() => {
    schedule()
    if (!clients.size && Date.now() - lastEventAt > QUIT_AFTER_MS) process.exit(0)
  }, 30000).unref()
}

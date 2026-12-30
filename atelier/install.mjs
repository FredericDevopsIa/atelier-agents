// L'installeur : copie l'Atelier dans ~/.atelier et ajoute ses hooks à chaque agent trouvé, sans toucher
// au reste de leurs réglages (une copie de chaque fichier est gardée avant le premier changement).
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DATA, HERE, HUB_URL, PORT, USER_HOME, ensureHub, openWindow, pagePath } from './common.mjs'

const SCRIPT = join(DATA, 'atelier.mjs').replace(/\\/g, '/')
/** `node` puis le chemin entre guillemets : marche dans cmd, PowerShell, bash et zsh. */
const commandFor = agent => `node "${SCRIPT}" hook ${agent}`
const MARK = 'atelier.mjs" hook'

const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(USER_HOME, '.claude')
const codexDir = () => process.env.CODEX_HOME || join(USER_HOME, '.codex')
const geminiDir = () => join(USER_HOME, '.gemini')
const opencodeDir = () => join(process.env.XDG_CONFIG_HOME || join(USER_HOME, '.config'), 'opencode')

/** Les hooks de chaque agent : l'événement, et s'il faut un filtre « tous les outils ». */
const AGENTS = {
  claude: {
    name: 'Claude', dir: claudeDir, file: () => join(claudeDir(), 'settings.json'), timeout: 5,
    events: [['SessionStart'], ['UserPromptSubmit'], ['PreToolUse', '*'], ['PostToolUse', '*'], ['PermissionRequest', '*'],
      ['Notification'], ['SubagentStart'], ['SubagentStop'], ['Stop'], ['SessionEnd']],
  },
  codex: {
    name: 'Codex', dir: codexDir, file: () => join(codexDir(), 'hooks.json'), timeout: 5,
    events: [['SessionStart'], ['UserPromptSubmit'], ['PreToolUse'], ['PermissionRequest'], ['PostToolUse'], ['SubagentStart'],
      ['SubagentStop'], ['Stop'], ['Interrupt', undefined, 2], ['SessionEnd', undefined, 2]],
  },
  gemini: {
    name: 'Gemini', dir: geminiDir, file: () => join(geminiDir(), 'settings.json'), timeout: 5000,
    events: [['SessionStart', '*'], ['SessionEnd', '*'], ['BeforeAgent', '*'], ['AfterAgent', '*'], ['BeforeTool', '*'], ['AfterTool', '*'], ['Notification', '*']],
  },
  opencode: { name: 'OpenCode', dir: opencodeDir, file: () => join(opencodeDir(), 'plugins', 'atelier.js') },
}

async function readJson(file) {
  if (!existsSync(file)) return {}
  const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
  if (!text.trim()) return {}

  return JSON.parse(text)
}

async function backup(file) {
  const copy = `${file}.avant-atelier`
  if (existsSync(file) && !existsSync(copy)) await copyFile(file, copy)
}

/** Retire nos hooks d'un réglage, sans toucher à ceux des autres. */
function withoutOurs(hooks) {
  const next = {}
  for (const [event, groups] of Object.entries(hooks ?? {})) {
    if (!Array.isArray(groups)) {
      next[event] = groups
      continue
    }
    const kept = groups
      .map(group => ({ ...group, hooks: (group.hooks ?? []).filter(one => !String(one.command ?? '').includes(MARK)) }))
      .filter(group => group.hooks.length)
    if (kept.length) next[event] = kept
  }

  return next
}

async function wireJson(key) {
  const agent = AGENTS[key]
  const file = agent.file()
  const settings = await readJson(file)
  const hooks = withoutOurs(settings.hooks)
  for (const [event, matcher, timeout] of agent.events) {
    const handler = { type: 'command', command: commandFor(key), timeout: timeout ?? agent.timeout }
    if (key === 'gemini') handler.name = 'atelier'
    hooks[event] = [...(hooks[event] ?? []), { ...(matcher ? { matcher } : {}), hooks: [handler] }]
  }
  await mkdir(agent.dir(), { recursive: true })
  await backup(file)
  await writeFile(file, `${JSON.stringify({ ...settings, hooks }, null, 2)}\n`)
}

async function unwireJson(key) {
  const file = AGENTS[key].file()
  if (!existsSync(file)) return false
  const settings = await readJson(file)
  const before = JSON.stringify(settings.hooks ?? {})
  const hooks = withoutOurs(settings.hooks)
  if (JSON.stringify(hooks) === before) return false
  const next = { ...settings, hooks }
  if (!Object.keys(hooks).length) delete next.hooks
  await writeFile(file, `${JSON.stringify(next, null, 2)}\n`)

  return true
}

async function wireOpencode() {
  const template = await readFile(join(HERE, 'opencode-plugin.js'), 'utf8')
  const file = AGENTS.opencode.file()
  await mkdir(join(opencodeDir(), 'plugins'), { recursive: true })
  await writeFile(file, template.replaceAll('__PORT__', String(PORT)).replaceAll('__SCRIPT__', JSON.stringify(SCRIPT)))
}

const isWired = async key => {
  const file = AGENTS[key].file()
  if (!existsSync(file)) return false
  if (key === 'opencode') return true
  try {
    return JSON.stringify((await readJson(file)).hooks ?? {}).includes(MARK.replace(/"/g, '\\"'))
  } catch {
    return false
  }
}

/** Copie les scripts et la page dans ~/.atelier, pour que les hooks gardent un chemin stable. */
async function copySelf() {
  await mkdir(join(DATA, 'web'), { recursive: true })
  if (resolve(HERE) !== resolve(DATA)) {
    for (const name of ['atelier.mjs', 'hub.mjs', 'install.mjs', 'common.mjs', 'opencode-plugin.js']) await copyFile(join(HERE, name), join(DATA, name))
    await copyFile(pagePath(), join(DATA, 'web', 'index.html'))
    await copyFile(join(dirname(pagePath()), 'gsap.min.js'), join(DATA, 'web', 'gsap.min.js'))
  }
  await writeFile(join(DATA, 'package.json'), '{ "type": "module", "private": true }\n')
}

export async function install(args) {
  const onlyAt = args.indexOf('--only')
  const only = onlyAt >= 0 ? String(args[onlyAt + 1] ?? '').split(',').map(one => one.trim().toLowerCase()).filter(Boolean) : undefined
  const unknown = (only ?? []).filter(key => !AGENTS[key])
  if (unknown.length) {
    console.error(`Agent inconnu : ${unknown.join(', ')}. Possibles : ${Object.keys(AGENTS).join(', ')}.`)
    process.exit(1)
  }
  const [major] = process.versions.node.split('.').map(Number)
  if (major < 18) {
    console.error(`Node.js 18 ou plus est nécessaire (tu as ${process.versions.node}).`)
    process.exit(1)
  }

  await copySelf()
  console.log(`Atelier copié dans ${DATA}\n`)
  const keys = only ?? Object.keys(AGENTS).filter(key => existsSync(AGENTS[key].dir()))
  if (!keys.length) {
    console.log("Aucun agent trouvé (Claude, Codex, Gemini ou OpenCode). Installe-en un, puis relance l'installation,")
    console.log('ou choisis-le à la main : atelier install --only codex')
  }
  for (const key of keys) {
    try {
      if (key === 'opencode') await wireOpencode()
      else await wireJson(key)
      console.log(`  ✔ ${AGENTS[key].name} branché (${AGENTS[key].file()})`)
    } catch (error) {
      console.log(`  ✘ ${AGENTS[key].name} : ${AGENTS[key].file()} n'a pas pu être lu (${error.message}). Rien n'a été changé.`)
    }
  }
  for (const key of Object.keys(AGENTS).filter(one => !keys.includes(one))) console.log(`  · ${AGENTS[key].name} : pas trouvé sur cet ordinateur`)

  console.log('\nÀ faire :')
  console.log('  - Redémarre les agents déjà ouverts pour qu\'ils lisent leurs nouveaux hooks.')
  if (keys.includes('codex')) console.log('  - Codex : tape /hooks une fois et approuve les hooks de l\'Atelier (Codex demande ton accord pour chaque nouveau hook).')
  if (keys.includes('gemini')) console.log('  - Gemini : si un avertissement sur un nouveau hook apparaît, accepte celui nommé « atelier ».')
  console.log(`  - Le tableau s'ouvre tout seul dès qu'un agent lance un sous-agent. Pour l'ouvrir à la main : node "${SCRIPT}" open`)
  console.log(`    (pour ne plus l'ouvrir tout seul : node "${SCRIPT}" auto off)`)

  if (!args.includes('--no-open') && (await ensureHub())) console.log(`\nTableau ouvert : ${openWindow()}`)
}

export async function uninstall() {
  for (const key of Object.keys(AGENTS)) {
    try {
      if (key === 'opencode') {
        if (existsSync(AGENTS.opencode.file())) {
          await rm(AGENTS.opencode.file())
          console.log('  ✔ OpenCode débranché')
        }
      } else if (await unwireJson(key)) console.log(`  ✔ ${AGENTS[key].name} débranché`)
    } catch (error) {
      console.log(`  ✘ ${AGENTS[key].name} : ${error.message}`)
    }
  }
  await fetch(`${HUB_URL}/quit`, { method: 'POST', headers: { 'x-atelier': '1' } }).catch(() => {})
  console.log(`\nL'Atelier est débranché. Ses fichiers restent dans ${DATA} : tu peux supprimer ce dossier.`)
}

export async function status() {
  for (const key of Object.keys(AGENTS)) {
    const found = existsSync(AGENTS[key].dir())
    console.log(`  ${(await isWired(key)) ? '✔ branché ' : found ? '· trouvé, pas branché' : '· pas trouvé'}  ${AGENTS[key].name}`)
  }
}

// Atelier des agents : envoie l'activité d'OpenCode au tableau local (http://127.0.0.1:__PORT__).
// Posé par « atelier install » ; « atelier uninstall » le retire.
import { spawn } from 'node:child_process'

const PORT = __PORT__
const SCRIPT = __SCRIPT__
let startingAt = 0

async function send(body) {
  const post = () => fetch(`http://127.0.0.1:${PORT}/hook?agent=opencode`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-atelier': '1' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(800),
  })
  try {
    await post()
  } catch {
    // Le tableau ne tourne pas : on le démarre, puis on réessaie une fois.
    if (Date.now() - startingAt > 5000) {
      startingAt = Date.now()
      try {
        spawn('node', [SCRIPT, 'hub'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
      } catch {}
    }
    await new Promise(done => setTimeout(done, 900))
    await post().catch(() => {})
  }
}

export const AtelierAgents = async ({ directory }) => {
  // Les sous-agents d'OpenCode sont des sessions enfants : on les rattache à leur parent.
  const parents = new Map()
  const emit = (name, sessionID, extra = {}) => {
    if (!sessionID) return
    const parent = parents.get(sessionID)
    const base = parent ? { session_id: parent, agent_id: sessionID } : { session_id: sessionID }
    send({ hook_event_name: name, cwd: directory, ...base, ...extra }).catch(() => {})
  }

  return {
    'chat.message': async (input, output) => {
      if (parents.has(input.sessionID)) return
      const prompt = (output?.parts ?? []).filter(part => part.type === 'text').map(part => part.text).join(' ')
      emit('UserPromptSubmit', input.sessionID, { prompt })
    },
    'tool.execute.before': async (input, output) => {
      emit('PreToolUse', input.sessionID, { tool_name: input.tool, tool_input: output?.args })
    },
    'tool.execute.after': async input => {
      emit('PostToolUse', input.sessionID, { tool_name: input.tool, tool_input: input.args })
    },
    event: async ({ event }) => {
      const p = event?.properties ?? {}
      switch (event?.type) {
        case 'session.created':
          if (p.info?.parentID) {
            parents.set(p.info.id, p.info.parentID)
            send({ hook_event_name: 'SubagentStart', session_id: p.info.parentID, agent_id: p.info.id, agent_type: 'sous-agent', description: p.info.title, cwd: p.info.directory ?? directory }).catch(() => {})
          } else emit('SessionStart', p.info?.id)
          break
        case 'session.idle': {
          const parent = parents.get(p.sessionID)
          if (parent) send({ hook_event_name: 'SubagentStop', session_id: parent, agent_id: p.sessionID, cwd: directory }).catch(() => {})
          else emit('Stop', p.sessionID)
          break
        }
        case 'session.error':
          if (!parents.has(p.sessionID)) emit('StopFailure', p.sessionID)
          break
        case 'permission.updated':
          emit('PermissionRequest', p.sessionID, { tool_name: p.type, tool_input: { description: p.title } })
          break
        case 'permission.replied':
          emit('PermissionDone', p.sessionID)
          break
        case 'session.deleted':
          if (!p.info?.parentID) emit('SessionEnd', p.info?.id)
          break
        default:
          break
      }
    },
  }
}

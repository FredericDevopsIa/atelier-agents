import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'atelier-agents',
  component: 'Pane',
  requestId: 'atelier-agents',
  props: {
    title: 'Atelier des agents',
    isFocused: false,
    bodyColumns: 130,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const agent = (id: string, status: string, description: string) => ({
  id,
  description,
  type: 'general-purpose',
  status,
  kind: 'local_agent',
  taskStatus: status === 'waiting' ? 'running' : status,
  label: description,
  startTime: 0,
  cwd: '/',
  tokenCount: 12400,
  tokenSamples: [],
  hasRow: true,
}) as never

test('les agents sont rangés dans leurs colonnes', async ($, on) => {
  on('agent.list', () => ({
    value: [
      agent('a1', 'running', 'Corriger le pied de page'),
      agent('a2', 'running', 'Lancer les tests'),
      agent('a3', 'completed', 'Lire la vidéo'),
    ],
  }))
  on('clock.now', () => ({ value: 65_000 }))
  on('ui.status', () => ({ value: undefined }))
  on('tool.call', () => ({ result: {} }))
  on('tool.check', (_, e) => ({ decision: (e as { command?: string }).command === 'npm test' ? 'ask' : 'allow' }))

  await $.tool.call({ tool: 'Edit', file_path: 'src/components/home/home-footer.tsx', agentId: 'a1' } as never)
  await $.tool.call({ tool: 'Bash', command: 'npm test', agentId: 'a2' } as never)
  await $.tool.check({ tool: 'Bash', command: 'npm test', agentId: 'a2' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)

  const all = texts.join('\n')
  expect(all).toContain('Au travail')
  expect(all).toContain('À valider')
  expect(all).toContain('Modifie home-foot')
  expect(all).toContain('Veut npm test')
  expect(all).toContain('Fini en')
  await ui.unmount()
})

test('sans agent, le tableau le dit', async ($, on) => {
  on('clock.now', () => ({ value: 0 }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const row = await ui.find({ type: 'Text', text: /Aucun agent/ })
  expect(row).toBeDefined()
  await ui.unmount()
})

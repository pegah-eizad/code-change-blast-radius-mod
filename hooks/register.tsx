import { atom, read, update } from 'claude-code'
import type { ClientProps, ElementConstructor, EngineInterface, Register } from 'claude-code'

import type { Report, Tier } from '../types'
import { frameAt } from './icons'

type Engine = EngineInterface
type Span = [number, number]
type Repo = { root: string; name: string }
type Hit = { repo: Repo; path: string; unit: string }
type Change = { file: string; names: string[] }
type Snapshot = { hashes: Map<string, string>; texts: Map<string, string> }

const reports = atom({ plugin: 'code-change-blast-radius', key: 'reports' } as const, [], {
  shape: 'reports-1',
})

const CODE = /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|astro|py|go|rs|rb|java|kt|swift|php|cs|scala|dart)$/i
const MANIFESTS = [
  'package.json',
  'pyproject.toml',
  'setup.py',
  'go.mod',
  'Cargo.toml',
  'Gemfile',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'composer.json',
  'pubspec.yaml',
]
const GENERIC_STEMS = new Set(['index', '__init__', 'mod', 'main', 'lib'])
const COMMON = new Set([
  'constructor',
  'render',
  'default',
  'props',
  'state',
  'value',
  'data',
  'init',
  'main',
  'self',
  'this',
  'test',
  'setup',
])
const KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'function',
  'else',
  'do',
  'try',
  'with',
  'new',
  'typeof',
  'await',
  'super',
])
const DECLARATIONS = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/,
  /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/,
  /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/,
  /^\s*(?:(?:public|private|protected|static|readonly|override)\s+)*([A-Za-z_$][\w$]*)\s*[:=]\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/,
  /^\s*(?:(?:public|private|protected|static|async|override|get|set)\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{=]*)?\{\s*$/,
]
const MAX_SYMBOLS = 12
const MAX_SPANS = 400
const LIST_MAX = 5
const KEPT_FILES = 50
const MAX_CHANGED = 20
const MAX_DIRTY_READS = 100
const RANK: Tier[] = ['local', 'contained', 'shared', 'atomic']

const COLORS: Record<Tier, string> = {
  local: 'green',
  contained: 'cyan',
  shared: 'yellow',
  atomic: 'red',
}

export const register: Register = on => {
  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    if (!CODE.test(e.file_path)) {
      return next(e)
    }
    const before = await readText($, e.file_path)
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true) {
      const after = await readText($, e.file_path)
      const all = e.replace_all === true
      const names = new Set([
        ...namesIn(before, spansOf(before, e.old_string, all)),
        ...namesIn(after, spansOf(after, e.new_string, all)),
      ])
      await record($, e.tool_use_id, e.file_path, [...names])
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    if (!CODE.test(e.file_path)) {
      return next(e)
    }
    const before = await readText($, e.file_path)
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true) {
      const after = e.content
      const a = before.split('\n')
      const b = after.split('\n')
      const names = new Set([
        ...namesIn(before, diffSpans(b, a)),
        ...namesIn(after, diffSpans(a, b)),
      ])
      await record($, e.tool_use_id, e.file_path, [...names])
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const root = (await git($, await $.session.cwd(), ['rev-parse', '--show-toplevel']))?.trim()
    if (!root) {
      return next(e)
    }
    const before = await snapshot($, root, true)
    const ran = await next(e)
    if (ran.deny !== undefined || before === null) {
      return ran
    }
    const after = await snapshot($, root, false)
    if (after === null) {
      return ran
    }
    const changed = [...after.hashes].filter(([path, hash]) => before.hashes.get(path) !== hash).map(([path]) => path)
    const changes: Change[] = []
    for (const path of changed.slice(0, MAX_CHANGED)) {
      const old = before.texts.get(path) ?? (await git($, root, ['show', `:${path}`])) ?? ''
      const now = await readText($, `${root}/${path}`)
      const a = old.split('\n')
      const b = now.split('\n')
      changes.push({
        file: `${root}/${path}`,
        names: [...new Set([...namesIn(old, diffSpans(b, a)), ...namesIn(now, diffSpans(a, b))])],
      })
    }
    if (changes.length > 0) {
      await recordAll($, e.tool_use_id, changes)
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }
    const report = (await read($, reports)).at(-1)
    if (report === undefined) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)
    const color = COLORS[report.tier]
    const room = Math.max(0, Math.min(LIST_MAX, e.props.maxRows - 6))
    const shown = report.files.slice(0, room)
    const more = report.total - shown.length
    const icon =
      e.surface === 'terminal' ? (
        burst($.ui.resolve(e).Client, report.id, report.tier)
      ) : (
        <Box key="icon" mono flexDirection="column">
          {frameAt(report.tier, null).map((line, r) => (
            <Text key={`r${r}`}>
              {line.map((seg, s) => (
                <Text key={`s${s}`} color={seg.color} bold={seg.bold} dimColor={seg.dim}>
                  {seg.text}
                </Text>
              ))}
            </Text>
          ))}
        </Box>
      )

    return (
      <Box flexDirection="column">
        <Box key="blast" gap={2} paddingX={1} borderStyle="round" borderColor={color}>
          {icon}
          <Box key="text" flexDirection="column">
            <Text key="tier" wrap="truncate-end">
              <Text bold color={color}>
                Blast radius: {report.tier}
              </Text>
              <Text dimColor> · {report.file}</Text>
            </Text>
            <Text key="sum" dimColor>
              {summary(report)}
            </Text>
            {shown.map((file, i) => (
              <Text key={`f${i}`} dimColor wrap="truncate-end">
                {'  '}
                {file}
              </Text>
            ))}
            {more > 0 && (
              <Text key="more" dimColor>
                {'  '}+ {more} more
              </Text>
            )}
          </Box>
        </Box>
      </Box>
    )
  })
}

function burst(Client: ElementConstructor<ClientProps>, id: string, tier: Tier) {
  return <Client key={`burst-${id}`} module="./burst.ts" props={{ tier }} />
}

function summary(report: Report): string {
  const names = report.symbols.length === 0 ? '' : listOf(report.symbols)
  if (report.tier === 'local') {
    return names === '' ? 'No shared name changed.' : `${names}: used by no other file.`
  }
  const files = `${report.total} ${report.total === 1 ? 'file' : 'files'}`
  if (report.tier === 'contained') {
    return `${names}: used by ${files} in the same folder.`
  }
  if (report.tier === 'shared') {
    const folders = new Set(report.files.map(parentOf)).size
    return `${names}: used by ${files} in ${folders} ${folders === 1 ? 'folder' : 'folders'} of this package.`
  }
  return `${names}: used by ${files} across ${report.units.join(', ')}.`
}

function listOf(names: string[]): string {
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3}`
}

async function readText($: Engine, path: string): Promise<string> {
  try {
    return await $.fs.read(path)
  } catch {
    return ''
  }
}

async function git($: Engine, cwd: string, args: string[]): Promise<string | null> {
  try {
    const run = await $.process.run(['git', '-C', cwd, ...args], { timeoutMs: 20000 })
    return run.exitCode === 0 ? run.stdout : null
  } catch {
    return null
  }
}

async function record($: Engine, id: string, file: string, names: string[]): Promise<void> {
  await recordAll($, id, [{ file, names }])
}

async function recordAll($: Engine, id: string, changes: Change[]): Promise<void> {
  try {
    const parts: Report[] = []
    for (const change of changes) {
      const part = await measure($, id, change.file, change.names)
      if (part !== null) {
        parts.push(part)
      }
    }
    const report = mergeReports(id, parts)
    if (report !== null) {
      await update($, reports, list => [...list.filter(r => r.id !== id), report].slice(-200))
    }
  } catch {
    return
  }
}

function mergeReports(id: string, parts: Report[]): Report | null {
  const first = parts[0]
  if (first === undefined) {
    return null
  }
  if (parts.length === 1) {
    return first
  }
  const tier = parts.reduce<Tier>((top, p) => (RANK.indexOf(p.tier) > RANK.indexOf(top) ? p.tier : top), 'local')
  const files = [...new Set(parts.flatMap(p => p.files))]
  const hidden = parts.reduce((sum, p) => sum + Math.max(0, p.total - p.files.length), 0)
  return {
    id,
    file: parts.map(p => p.file).join(', '),
    tier,
    symbols: [...new Set(parts.flatMap(p => p.symbols))],
    files: files.slice(0, KEPT_FILES),
    total: files.length + hidden,
    units: [...new Set(parts.flatMap(p => p.units))],
  }
}

async function snapshot($: Engine, root: string, keepTexts: boolean): Promise<Snapshot | null> {
  const listed = await git($, root, ['ls-files', '-m', '-o', '--exclude-standard', '--full-name', '-z'])
  if (listed === null) {
    return null
  }
  const paths = [...new Set(listed.split('\0').filter(p => p !== '' && CODE.test(p) && !p.includes('node_modules/')))]
  const hashes = new Map<string, string>()
  const texts = new Map<string, string>()
  if (paths.length === 0) {
    return { hashes, texts }
  }
  const out = await git($, root, ['hash-object', '--', ...paths])
  const lines = (out ?? '').split('\n')
  paths.forEach((path, i) => {
    const hash = lines[i]
    if (hash) {
      hashes.set(path, hash)
    }
  })
  if (keepTexts) {
    for (const path of paths.slice(0, MAX_DIRTY_READS)) {
      texts.set(path, await readText($, `${root}/${path}`))
    }
  }
  return { hashes, texts }
}

async function measure($: Engine, id: string, file: string, names: string[]): Promise<Report | null> {
  const top = await git($, parentOf(file), ['rev-parse', '--show-toplevel', '--show-prefix'])
  if (top === null) {
    return null
  }
  const [root = '', prefix = ''] = top.split('\n')
  const rel = prefix + baseOf(file)
  const home: Repo = { root, name: baseOf(root) }
  const repos = [home, ...(await siblings($, root))]
  const roots = new Map<string, string[]>()
  for (const repo of repos) {
    roots.set(repo.root, await unitRoots($, repo.root))
  }
  const homeUnit = unitOf(roots.get(root) ?? [''], rel)
  const homeLabel = labelOf(home, homeUnit)
  const symbols = names.filter(n => n.length >= 3 && !COMMON.has(n)).slice(0, MAX_SYMBOLS)
  const base = { id, file: rel, symbols, units: [homeLabel] }
  if (symbols.length === 0) {
    return { ...base, tier: 'local', files: [], total: 0 }
  }

  const keys = moduleKeys(rel)
  const pkg = await packageName($, root, homeUnit)
  if (pkg !== null) {
    keys.push(pkg)
  }

  const hits: Hit[] = []
  for (const repo of repos) {
    const withSymbol = await grepFiles($, repo.root, symbols)
    if (withSymbol.size === 0) {
      continue
    }
    const withKey = await grepFiles($, repo.root, keys)
    for (const path of withSymbol) {
      if (!withKey.has(path) || (repo.root === root && path === rel)) {
        continue
      }
      hits.push({ repo, path, unit: labelOf(repo, unitOf(roots.get(repo.root) ?? [''], path)) })
    }
  }

  const units = [...new Set([homeLabel, ...hits.map(h => h.unit)])]
  const files = hits.map(h => (h.repo.root === root ? h.path : `${h.repo.name}/${h.path}`))
  const tier: Tier =
    hits.length === 0
      ? 'local'
      : units.length > 1
        ? 'atomic'
        : hits.every(h => h.repo.root === root && parentOf(h.path) === parentOf(rel))
          ? 'contained'
          : 'shared'
  return { ...base, tier, units, files: files.slice(0, KEPT_FILES), total: files.length }
}

async function siblings($: Engine, root: string): Promise<Repo[]> {
  let config: unknown
  try {
    config = JSON.parse(await $.fs.read(`${root}/.code-change-blast-radius.json`))
  } catch {
    return []
  }
  const list = (config as { repos?: unknown })?.repos
  if (!Array.isArray(list)) {
    return []
  }
  const out: Repo[] = []
  for (const entry of list) {
    if (typeof entry !== 'string') {
      continue
    }
    const path = entry.startsWith('/') ? entry : `${root}/${entry}`
    const top = (await git($, path, ['rev-parse', '--show-toplevel']))?.trim()
    if (top && top !== root && !out.some(r => r.root === top)) {
      out.push({ root: top, name: baseOf(top) })
    }
  }
  return out
}

async function unitRoots($: Engine, root: string): Promise<string[]> {
  const out = await git($, root, ['ls-files', '--full-name', '--', ...MANIFESTS.map(m => `:(glob)**/${m}`)])
  const dirs = new Set([''])
  for (const line of (out ?? '').split('\n')) {
    if (line !== '' && !line.includes('node_modules/')) {
      dirs.add(parentOf(line))
    }
  }
  return [...dirs].sort((a, b) => b.length - a.length)
}

function unitOf(roots: string[], path: string): string {
  return roots.find(r => r === '' || path.startsWith(`${r}/`)) ?? ''
}

function labelOf(repo: Repo, unit: string): string {
  return unit === '' ? repo.name : `${repo.name}/${unit}`
}

function moduleKeys(rel: string): string[] {
  const stem = baseOf(rel).replace(/\.[^.]+$/, '')
  const dir = baseOf(parentOf(rel))
  if (/\.go$/.test(rel) || GENERIC_STEMS.has(stem)) {
    return dir === '' ? [stem] : [dir]
  }
  return [stem]
}

async function packageName($: Engine, root: string, unit: string): Promise<string | null> {
  const dir = unit === '' ? root : `${root}/${unit}`
  const json = await readText($, `${dir}/package.json`)
  if (json !== '') {
    try {
      const name = (JSON.parse(json) as { name?: unknown }).name
      if (typeof name === 'string' && name !== '') {
        return name
      }
    } catch {
      return null
    }
  }
  const py = (await readText($, `${dir}/pyproject.toml`)).match(/^name\s*=\s*["']([^"']+)["']/m)
  if (py?.[1]) {
    return py[1].replace(/-/g, '_')
  }
  const go = (await readText($, `${dir}/go.mod`)).match(/^module\s+(\S+)/m)
  return go?.[1] ?? null
}

async function grepFiles($: Engine, root: string, words: string[]): Promise<Set<string>> {
  if (words.length === 0) {
    return new Set()
  }
  const out = await git($, root, [
    'grep',
    '-l',
    '-I',
    '-w',
    '-F',
    '--untracked',
    '--full-name',
    ...words.flatMap(w => ['-e', w]),
    '--',
    '.',
    ':(exclude,glob)**/node_modules/**',
  ])
  return new Set((out ?? '').split('\n').filter(line => line !== '' && CODE.test(line)))
}

function spansOf(text: string, needle: string, all: boolean): Span[] {
  const out: Span[] = []
  if (needle === '' || text === '') {
    return out
  }
  const height = needle.split('\n').length - 1
  let from = 0
  while (out.length < MAX_SPANS) {
    const at = text.indexOf(needle, from)
    if (at < 0) {
      break
    }
    const start = text.slice(0, at).split('\n').length - 1
    out.push([start, start + height])
    if (!all) {
      break
    }
    from = at + needle.length
  }
  return out
}

function diffSpans(from: string[], to: string[]): Span[] {
  const seen = new Map<string, number>()
  for (const line of from) {
    seen.set(line, (seen.get(line) ?? 0) + 1)
  }
  const out: Span[] = []
  to.forEach((line, i) => {
    const left = seen.get(line) ?? 0
    if (left > 0) {
      seen.set(line, left - 1)
    } else if (line.trim() !== '' && out.length < MAX_SPANS) {
      out.push([i, i])
    }
  })
  return out
}

function namesIn(text: string, spans: Span[]): string[] {
  const lines = text.split('\n')
  const names = new Set<string>()
  for (const [start, end] of spans) {
    let first = -1
    for (let i = start; i <= end && i < lines.length; i += 1) {
      const line = lines[i] ?? ''
      const name = declName(line)
      if (name !== null) {
        names.add(name)
      }
      if (first < 0 && line.trim() !== '') {
        first = i
      }
    }
    if (first < 0) {
      continue
    }
    let floor = indentOf(lines[first] ?? '')
    for (let j = first - 1; j >= 0 && floor > 0; j -= 1) {
      const line = lines[j] ?? ''
      if (line.trim() === '') {
        continue
      }
      const indent = indentOf(line)
      if (indent < floor) {
        const name = declName(line)
        if (name !== null) {
          names.add(name)
        }
        floor = indent
      }
    }
  }
  return [...names]
}

function declName(line: string): string | null {
  for (const pattern of DECLARATIONS) {
    const name = line.match(pattern)?.[1]
    if (name !== undefined && !KEYWORDS.has(name)) {
      return name
    }
  }
  return null
}

function indentOf(line: string): number {
  return (line.match(/^[ \t]*/)?.[0] ?? '').replace(/\t/g, '    ').length
}

function parentOf(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

function baseOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

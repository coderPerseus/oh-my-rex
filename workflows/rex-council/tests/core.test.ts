import { test, expect, beforeEach, afterEach, spyOn } from 'bun:test'
import {
  mkdirSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  statSync,
  readdirSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe } from 'bun:test'
import { nativeCommand, prepareInvocation } from '../src/agents/registry'
import { validateConfig } from '../src/config'
import {
  findExecutables,
  probeVersion,
  directories,
  resolveApps,
  resolveInterpreter,
} from '../src/agents/discovery'
import { menu, resolveCommand } from '../src/commands/registry'
import { parseRecipients } from '../src/commands/recipients'
import { ConsoleUI, completePath } from '../src/console'
import { Native, blocked, echoed } from '../src/native'
import { Controls, NativeControls, identity } from '../src/controls'
import { Direct, history } from '../src/direct'
import { save, read, type Layout } from '../src/storage'
import { digit } from './digits'
import { nativeExec } from '../src/rex/layout'
import { Bundle } from '../src/files'
let dir: string, l: Layout

function script(name: string, body: string) {
  const path = join(dir, name)
  writeFileSync(path, '#!/bin/sh\ncd "$(dirname "$0")"\n' + body + '\n', { mode: 0o700 })
  return path
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rex-check-'))
  l = {
    session: 's',
    bar: 'b',
    window: 'w',
    title: 'test',
    cwd: dir,
    folder: dir,
    apps: {},
    rex: '',
    panes: { pi: 'p' },
    config: { agents: ['pi'], mode: 'direct', models: {}, paths: {} },
  }
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('agent configuration', () => {
  test('full approval flags and models in both modes', () => {
    for (const [n, flag] of Object.entries({
      claude: '--dangerously-skip-permissions',
      codex: '--dangerously-bypass-approvals-and-sandbox',
      pi: '--approve',
      omp: '--auto-approve',
      gemini: '--yolo',
      opencode: '--auto',
      kimi: '--yolo',
    })) {
      for (const out of [undefined, 'answer']) {
        const args = out
          ? prepareInvocation(n, n, 'vendor/model', {
              prompt: 'hello',
              images: [],
              output: dir + '/answer',
            }).command
          : nativeCommand(n, n, 'vendor/model')
        expect(args).toContain(flag)
        expect(args).toContain('vendor/model')
      }
    }
  })
  test('private config, invalid models and overrides', () => {
    const c = { ...l.config, models: { pi: 'provider/model' } }
    const path = join(dir, 'config.json')
    save(path, c)
    expect(validateConfig(read(path))).toEqual(c)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    for (const bad of [
      { agents: ['pi', 'pi'] },
      { agents: ['toString'] },
      { models: { pi: '--bad' } },
      { paths: { pi: './bad' } },
    ])
      expect(() => validateConfig({ ...c, ...bad })).toThrow()
    expect(() => resolveApps({ ...c, paths: { pi: dir + '/missing' } }, dir)).toThrow()
  })
  test('discovery ignores relative and project; spaces, symlinks, no execution', () => {
    const p = script('hello world', 'touch marker')
    symlinkSync(p, dir + '/alias')
    expect(directories(realpathSync(dir), ':.:./bin:' + dir)).not.toContain(realpathSync(dir))
    expect(findExecutables('pi', p)).toEqual([p])
    expect(findExecutables('pi', dir + '/alias')).toEqual([dir + '/alias'])
    expect(findExecutables('pi', dir)).toEqual([])
    const path = dir + '/regular'
    writeFileSync(path, 'no')
    expect(findExecutables('pi', path)).toEqual([])
    expect(existsSync(dir + '/marker')).toBeFalse()
    writeFileSync(p, '#!/usr/bin/env imaginary-runtime\n')
    expect(() => resolveInterpreter(p)).toThrow()
  })
  test('bounded doctor', async () => {
    const ok = script('ok', 'echo v0.3'),
      slow = script('slow', 'exec sleep 5'),
      fail = script('bad', 'exit 3')
    expect(await probeVersion(ok)).toBe('v0.3')
    expect(await probeVersion(fail)).toContain('失败')
    expect(await probeVersion(slow, 60)).toContain('超时')
  })
})

describe('prompt routing', () => {
  test('receivers and command context', () => {
    expect(parseRecipients('@codex,pi,codex', ['pi', 'codex'])).toEqual(['codex', 'pi'])
    expect(() => parseRecipients('bad', ['pi'])).toThrow()
    expect(menu('native', '/', []).flat()).not.toContain('/sum')
    expect(menu('direct', '/s', [])[0][0]).toBe('/sum')
    expect(menu('busy', '/r', [])[0][0]).toBe('/resume')
    expect(menu('busy', '/', []).flat()).toContain('/cancel')
    for (const text of ['/Users/me', 'see /', '多行\n/pa'])
      expect(menu('native', text, [])).toHaveLength(0)
  })
  test('short panel selection, tab never dispatches, Ctrl+G retains text', () => {
    const sent: string[] = [],
      keys: string[] = []
    const ui = new ConsoleUI({
      context: () => 'native',
      names: ['pi'],
      title: () => '测试',
      key: (action) => keys.push(action),
      submit: (t) => sent.push(t),
    })
    Object.defineProperty(ui.terminal, 'rows', { value: 8 })
    ui.set('/pa')
    expect(ui.render(35).length).toBeLessThanOrEqual(8)
    ui.input('\t')
    expect(ui.editor.getText()).toBe('/pause')
    expect(sent).toHaveLength(0)
    ui.input('\x07')
    expect(keys).toEqual(['toggle'])
    expect(ui.editor.getText()).toBe('/pause')
    ui.input('\x1b[B')
    ui.input('\r')
    expect(sent).toEqual(['/pause'])
  })
  test('login and unrelated screen changes cannot authorize return', () => {
    for (const s of ['Folder access', 'Select login method', 'Enter to confirm', 'Do you trust'])
      expect(blocked(s)).toBeTrue()
    expect(echoed('ready', 'new banner', 'abc')).toBeFalse()
    expect(echoed('ready', '> abc\ndef', 'abc\ndef')).toBeTrue()
  })
})

function sleeper() {
  return Bun.spawn(['/bin/sleep', '30'], { detached: true })
}

function stopped(pid: number) {
  return Bun.spawnSync(['/bin/ps', '-o', 'stat=', '-p', String(pid)])
    .stdout.toString()
    .includes('T')
}

test('pause on registration, repeated pause, resume and stale identity', async () => {
  const p = sleeper(),
    c = new Controls()
  try {
    c.pause()
    c.register('pi', p.pid)
    c.pause()
    await Bun.sleep(50)
    expect(stopped(p.pid)).toBeTrue()
    c.resume()
    await Bun.sleep(30)
    expect(stopped(p.pid)).toBeFalse()
    c.pause()
    c.held.set('pi', { pid: p.pid, id: 'replaced' })
    c.resume()
    expect(stopped(p.pid)).toBeTrue()
    expect(() => identity(process.pid)).toThrow()
    expect(() => identity(0)).toThrow()
  } finally {
    p.kill('SIGKILL')
    await p.exited
  }
})

describe('native delivery', () => {
  let child: ReturnType<typeof sleeper>
  let app: Native
  beforeEach(() => {
    child = sleeper()
    save(dir + '/pi.pid', String(child.pid))
    const pane = {
      child: { user_id: process.getuid!(), pid: child.pid, name: 'pi' },
      foreground: { pid: child.pid },
      modes: [{ number: 2004, set: true }],
    }
    save(dir + '/pane', pane)
    l.rex = script(
      'rex',
      'echo "$*" >> log\ncase "$1" in\n block) cat pane;;\n capture) cat content;;\n send) cat > content;touch pasted;;\nesac',
    )
    save(dir + '/content', 'ready')
    app = new Native(l)
  })
  afterEach(async () => {
    child.kill('SIGKILL')
    await child.exited
  })
  test('draft is bracketed and go only sends one scoped enter', async () => {
    expect((await app.deliver('pi', 'abc\ndef', false)).state).toBe('draft')
    expect(readFileSync(dir + '/content', 'utf8')).toBe('\x1b[200~abc\ndef\x1b[201~')
    expect(readFileSync(dir + '/log', 'utf8')).not.toContain('send-key')
    expect((await app.deliver('pi', '', true)).state).toBe('submitted')
    expect((await app.deliver('pi', '', true)).state).toBe('skipped')
    expect(readFileSync(dir + '/log', 'utf8').match(/send-key -s s -b p enter/g)).toHaveLength(1)
  })
  test('different PID blocks even a pending submission', async () => {
    expect((await app.deliver('pi', 'first', false)).state).toBe('draft')
    save(dir + '/pi.pid', '9999999')
    expect(await app.deliver('pi', '', true)).toEqual({ state: 'skipped', reason: 'Agent 不在前台' })
    expect(readFileSync(dir + '/log', 'utf8')).not.toContain('send-key')
  })
  test('pause and immediate resume after paste never enqueue enter', async () => {
    const pending = app.deliver('pi', 'next', true)
    for (let i = 0; i < 150 && !existsSync(dir + '/pasted'); i++) await Bun.sleep(15)
    expect(existsSync(dir + '/pasted')).toBeTrue()
    await app.controls.change('pause')
    await app.controls.change('resume')
    expect(await pending).toEqual({ state: 'skipped', reason: '已中断' })
    expect(readFileSync(dir + '/log', 'utf8')).not.toContain('send-key')
  })
  test('pending Rex captures overlap and a pause prevents both pastes', async () => {
    l.config.agents = ['pi', 'omp']
    l.panes.omp = 'q'
    save(dir + '/omp.pid', String(child.pid))
    l.rex = script(
      'slow-rex',
      [
        'case "$1" in',
        'block) cat pane;;',
        'capture) touch "waiting-$5"; for i in $(seq 1 100); do [ -f release ] && break; sleep .02; done; test -f release || exit 3; cat content;;',
        'send|send-key) touch unexpected;;',
        'esac',
      ].join('\n'),
    )
    const pending = Promise.all(l.config.agents.map((name) => app.deliver(name, 'check', true)))
    try {
      for (let i = 0; i < 120 && !['p', 'q'].every((id) => existsSync(dir + '/waiting-' + id)); i++)
        await Bun.sleep(10)
      expect(existsSync(dir + '/waiting-p')).toBeTrue()
      expect(existsSync(dir + '/waiting-q')).toBeTrue()
      app.controls.epoch++
    } finally {
      save(dir + '/release', 'ok')
    }
    const receipts = await pending
    expect(receipts.map((receipt) => receipt.state === 'skipped' && receipt.reason)).toEqual([
      '已中断',
      '已中断',
    ])
    expect(existsSync(dir + '/unexpected')).toBeFalse()
  })
  test('login gate blocks paste and return', async () => {
    save(dir + '/content', 'Folder access')
    expect(await app.deliver('pi', 'hi', true)).toEqual({ state: 'skipped', reason: '请先完成启动选择' })
    expect(existsSync(dir + '/pasted')).toBeFalse()
  })
})
const quiet = () => {}

describe('direct rounds', () => {
  test('retry only failed agents with immutable snapshots', async () => {
    l.config.agents = ['pi', 'omp']
    l.apps.pi = script('pi', 'cat > pi-input; echo pi >> count; echo success')
    l.apps.omp = script(
      'omp',
      'cat > omp-input; if [ ! -f marker ];then touch marker;exit 1;fi;echo retried',
    )
    const a = new Direct(l)
    save(dir + '/data.txt', 'initial')
    await a.handle(dir + '/data.txt', quiet)
    expect(a.last?.answers.pi.body).toBe('success')
    expect(a.last?.answers.omp.state).toBe('error')
    save(dir + '/data.txt', 'changed')
    await a.handle('/retry', quiet)
    expect(readFileSync(dir + '/count', 'utf8')).toBe('pi\n')
    expect(readFileSync(dir + '/omp-input', 'utf8')).toContain('initial')
    expect(a.last?.answers.omp.body).toBe('retried')
    await a.handle('/sum pi', quiet)
    expect(readFileSync(dir + '/pi-input', 'utf8')).toContain('retried')
  })
  test('new clears memory and preserves the completed record', async () => {
    l.apps.pi = script('pi', 'cat >/dev/null; echo done')
    const a = new Direct(l)
    await a.handle('hello', quiet)
    expect(a.history.pi).toHaveLength(1)
    await a.handle('/new', quiet)
    expect(a.last).toBeUndefined()
    expect(a.history).toEqual({})
    expect(readFileSync(dir + '/0001.md', 'utf8')).toContain('done')
  })
  test('pause and resume affect only the unfinished agent', async () => {
    l.config.agents = ['pi', 'omp']
    l.apps.pi = script('pi', 'cat >/dev/null;echo quick')
    l.apps.omp = script('omp', 'cat >/dev/null;exec sleep 30')
    const a = new Direct(l)
    const running = a.handle('test', quiet)
    for (let i = 0; i < 100 && !a.last?.answers.pi; i++) await Bun.sleep(30)
    try {
      expect(a.last?.answers.pi.body).toBe('quick')
      await a.handle('/pause', quiet)
      expect([...a.controls!.held.keys()]).toEqual(['omp'])
      const pid = a.controls!.held.get('omp')!.pid
      expect(stopped(pid)).toBeTrue()
      await a.handle('/continue', quiet)
      expect(stopped(pid)).toBeFalse()
    } finally {
      a.cancel()
      await running
    }
  })
  test('cancel paused job removes its private image copy', async () => {
    l.apps.pi = script('pi', 'cat >/dev/null;exec sleep 30')
    writeFileSync(dir + '/photo.png', digit(7))
    const a = new Direct(l)
    const job = a.handle(dir + '/photo.png', quiet)
    try {
      for (let i = 0; i < 100 && !a.controls?.jobs.size; i++) await Bun.sleep(20)
      expect(readFileSync(a.temp + '/1.png')).toEqual(digit(7))
      await a.handle('/stop', quiet)
      expect(a.controls?.paused).toBeTrue()
    } finally {
      await a.handle('/cancel', quiet)
      await job
    }
    expect(a.last?.answers.pi.body).toBe('已取消')
    expect(readdirSync(dir).filter((x) => x.startsWith('.tmp'))).toEqual([])
  })
  test('empty stdout is a failed answer', async () => {
    const a = new Direct(l)
    l.apps.pi = script('pi', 'cat >/dev/null')
    await a.handle('hello', quiet)
    expect(a.last?.answers.pi.body).toBe('未收到回答')
  })
  test('unknown agent rejects before any dispatch', async () => {
    const app = new Direct(l)
    await expect(app.handle('@unknown anything', quiet)).rejects.toThrow('可选')
    expect(app.id).toBe(0)
  })
  describe('serialized history', () => {
    test('retains latest six complete pairs', () => {
      const pairs = Array.from({ length: 8 }, (_, i) => ({ question: String(i), answer: 'ok' }))
      expect(JSON.parse(history(pairs))).toEqual(pairs.slice(2))
    })
    test('drops oldest pair as a whole', () => {
      const last = { question: 'q', answer: 'abc' }
      expect(JSON.parse(history([{ question: 'old', answer: 'x'.repeat(24000) }, last]))).toEqual([last])
    })
    test('truncates fields within JSON budget without breaking escaped characters', () => {
      const answer = '🐌"\n'.repeat(25000)
      const json = history([{ question: 'q', answer }])
      expect(Array.from(json).length).toBeLessThanOrEqual(24000)
      const [pair] = JSON.parse(json)
      expect(pair.question).toBe('q')
      expect(pair.answer.length).toBeGreaterThan(5000)
      expect(answer.startsWith(pair.answer)).toBeTrue()
    })
  })
  test('busy help and aliases follow the suggestion registry', async () => {
    const app = new Direct(l)
    app.busy = true
    const messages: string[] = []
    await app.handle('/help', (text) => messages.push(text))
    expect(messages[0]).toContain('/cancel')
    expect(resolveCommand('direct', '/tun')?.name).toBe('tui')
    expect(resolveCommand('native', '/stop')?.name).toBe('pause')
    expect(resolveCommand('busy', '/continue')?.name).toBe('resume')
  })
})

test('path completion is separate from commands and receiver names', () => {
  save(dir + '/编号 123.txt', 'test')
  expect(completePath('总结 @' + dir + '/编号')?.suffix).toBe('\\ 123.txt')
  expect(completePath('@pi')).toBeUndefined()
})

test('previously stopped job is never adopted or resumed', async () => {
  const p = sleeper(),
    c = new Controls()
  try {
    c.register('test', p.pid)
    process.kill(p.pid, 'SIGSTOP')
    await Bun.sleep(50)
    c.pause()
    expect(c.held.size).toBe(0)
    c.resume()
    expect(stopped(p.pid)).toBeTrue()
  } finally {
    p.kill('SIGKILL')
    await p.exited
  }
})

test('partial result summary omits failures and keeps histories separate', async () => {
  l.config.agents = ['pi', 'omp']
  l.apps.pi = script('pi', 'cat > prompt; echo healthy')
  l.apps.omp = script('omp', 'cat >/dev/null; echo ECONNREFUSED >&2; exit 2')
  const a = new Direct(l)
  await a.handle('hello', quiet)
  expect(a.last?.answers.omp.body).toContain('连接失败')
  await a.handle('/sum pi', quiet)
  const summary = readFileSync(dir + '/prompt', 'utf8')
  expect(summary).toContain('healthy')
  expect(summary).not.toContain('连接失败')
  expect(a.history.omp).toHaveLength(0)
})

test('Kimi prompt and image copies removed on failure', async () => {
  l.config.agents = ['kimi']
  l.apps.kimi = script('kimi', 'echo "$*" > argv; exit 1')
  const a = new Direct(l)
  writeFileSync(dir + '/photo.png', digit(2))
  await a.handle('TEST_TEXT ' + dir + '/photo.png', quiet)
  expect(readFileSync(dir + '/argv', 'utf8')).not.toContain('TEST_TEXT')
  expect(readdirSync(dir).filter((x) => x.startsWith('.tmp'))).toHaveLength(0)
})

test('home discovery permits user toolchains, project discovery excludes local binaries', () => {
  const child = join(dir, 'toolchain')
  mkdirSync(child)
  const probe = Bun.spawnSync(
    [
      process.execPath,
      '-e',
      "import {directories} from './src/agents/discovery'; console.log(JSON.stringify(directories(process.env.HOME, process.env.TEST_BIN)))",
    ],
    { env: { ...process.env, HOME: realpathSync(dir), TEST_BIN: child } },
  )
  expect(probe.exitCode).toBe(0)
  expect(JSON.parse(probe.stdout.toString())).toContain(realpathSync(child))
  expect(directories(realpathSync(dir), child)).not.toContain(realpathSync(child))
})

test('native exec inherits PATH and umask, only pid record is private', () => {
  const path = dir + '/custom:/usr/bin:/bin'
  const pid = dir + '/pid'
  const result = Bun.spawnSync(
    [
      '/bin/sh',
      '-c',
      'umask 027; exec /bin/sh -c "$@"',
      '_',
      nativeExec,
      '_',
      pid,
      '/bin/sh',
      '-c',
      'echo "$PATH";echo $$;touch example; mkdir folder',
    ],
    { cwd: dir, env: { ...process.env, PATH: path } },
  )
  expect(result.success).toBeTrue()
  expect(result.stdout.toString().trim()).toBe(path + '\n' + readFileSync(pid, 'utf8').trim())
  expect(statSync(pid).mode & 0o777).toBe(0o600)
  expect(statSync(dir + '/example').mode & 0o777).toBe(0o640)
  expect(statSync(dir + '/folder').mode & 0o777).toBe(0o750)
})

test('direct subprocess inherits PATH and caller mask, records stay private', async () => {
  l.apps.pi = script('pi', 'cat >/dev/null; touch project; echo "$PATH"')
  const a = new Direct(l)
  await a.handle('hello', quiet)
  expect(a.last?.answers.pi.body).toBe(process.env.PATH!)
  expect(statSync(dir + '/project').mode & 0o777).toBe(0o666 & ~process.umask())
  expect(statSync(dir + '/0001.md').mode & 0o777).toBe(0o600)
})

test('exit releases owned native group after Rex disappears, never a stale identity', async () => {
  const p = sleeper(),
    other = sleeper(),
    c = new NativeControls(l)
  try {
    save(dir + '/pi.pid', String(p.pid))
    const json = JSON.stringify({
      child: { pid: p.pid, user_id: process.getuid!(), name: 'pi' },
      foreground: { pid: p.pid },
    })
    l.rex = script('rex', "echo '" + json + "'")
    await c.change('pause')
    process.kill(other.pid, 'SIGSTOP')
    c.held.set('invalid', { pid: other.pid, id: 'stale' })
    await Bun.sleep(40)
    expect(stopped(p.pid)).toBeTrue()
    l.rex = dir + '/removed'
    c.releaseOnExit()
    await Bun.sleep(40)
    expect(stopped(p.pid)).toBeFalse()
    expect(stopped(other.pid)).toBeTrue()
  } finally {
    p.kill('SIGKILL')
    other.kill('SIGKILL')
    await Promise.all([p.exited, other.exited])
  }
})

test('installer checks the supplied bare filename even if an older PATH copy exists', () => {
  const bin = dir + '/bin'
  mkdirSync(bin)
  writeFileSync(bin + '/multiag', '#!/bin/sh\nexit 17\n', { mode: 0o700 })
  const candidate = script('multiag', 'touch checked')
  const p = Bun.spawnSync([join(process.cwd(), 'install-next.sh'), '--binary', 'multiag'], {
    cwd: dir,
    env: { ...process.env, HOME: dir, PATH: bin + ':/usr/bin:/bin' },
  })
  expect(p.success).toBeTrue()
  expect(existsSync(dir + '/checked')).toBeTrue()
  for (const name of ['multiag', 'council-next'])
    expect(readFileSync(dir + '/.local/bin/' + name)).toEqual(readFileSync(candidate))
})
for (const action of ['resume', 'cancel']) {
  test('pause during attachment parsing gates launch until ' + action, async () => {
    let finish!: (q: string) => void
    const parsing = new Promise<string>((resolve) => {
      finish = resolve
    })
    const mock = spyOn(Bundle.prototype, 'parse').mockImplementation(() => parsing)
    l.apps.pi = script('pi', 'cat >/dev/null;echo started >> starts;echo OK')
    const a = new Direct(l)
    try {
      const job = a.handle('hello', quiet)
      await a.handle('/pause', quiet)
      finish('parsed')
      await Bun.sleep(80)
      expect(a.controls?.paused).toBeTrue()
      expect(a.id).toBe(0)
      expect(existsSync(dir + '/starts')).toBeFalse()
      await a.handle('/' + action, quiet)
      await job
      if (action === 'resume') expect(readFileSync(dir + '/starts', 'utf8')).toBe('started\n')
      else expect(existsSync(dir + '/starts')).toBeFalse()
      expect(a.busy).toBeFalse()
    } finally {
      finish('parsed')
      a.cancel()
      mock.mockRestore()
    }
  })
}

test('upgrade and rollback switch both command names without changing Python council', () => {
  const bin = join(dir, '.local/bin')
  const release = join(dir, '.local/share/rex-council-next/releases/old')
  mkdirSync(bin, { recursive: true })
  mkdirSync(release, { recursive: true })
  const old = join(release, 'council-next')
  const alias = join(bin, 'council-next')
  const entry = join(bin, 'multiag')
  writeFileSync(old, '#!/bin/sh\necho old\n', { mode: 0o700 })
  writeFileSync(join(bin, 'council'), 'python')
  symlinkSync(old, alias)
  const candidate = script('new-cli', 'echo new')
  const install = (...args: string[]) =>
    Bun.spawnSync([join(process.cwd(), 'install-next.sh'), ...args], {
      env: { ...process.env, HOME: dir },
    }).exitCode
  expect(install('--binary', candidate)).toBe(0)
  for (const name of [entry, alias]) expect(readFileSync(name)).toEqual(readFileSync(candidate))
  expect(install('--rollback')).toBe(0)
  for (const name of [entry, alias]) expect(realpathSync(name)).toBe(realpathSync(old))
  expect(install('--rollback')).toBe(0)
  expect(readFileSync(alias)).toEqual(readFileSync(candidate))
  expect(readFileSync(join(bin, 'council'), 'utf8')).toBe('python')
})

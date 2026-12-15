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
import { command, validate, find, version, directories, resolveApps, interpreter } from '../src/agents'
import { menu, ConsoleUI, completePath } from '../src/console'
import { Native, blocked, echoed, select } from '../src/native'
import { Controls, identity } from '../src/controls'
import { Direct, history } from '../src/direct'
import { save, read, type Layout } from '../src/storage'
import { digit } from './digits'
import { nativeExec } from '../src/rex'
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
      const args = command(n, n, 'vendor/model', out)
      expect(args).toContain(flag)
      expect(args).toContain('vendor/model')
    }
  }
})
test('private config, invalid models and overrides', () => {
  const c = { ...l.config, models: { pi: 'provider/model' } }
  const path = join(dir, 'config.json')
  save(path, c)
  expect(validate(read(path))).toEqual(c)
  expect(statSync(path).mode & 0o777).toBe(0o600)
  for (const bad of [
    { agents: ['pi', 'pi'] },
    { agents: ['toString'] },
    { models: { pi: '--bad' } },
    { paths: { pi: './bad' } },
  ])
    expect(() => validate({ ...c, ...bad })).toThrow()
  expect(() => resolveApps({ ...c, paths: { pi: dir + '/missing' } }, dir)).toThrow()
})
test('discovery ignores relative and project; spaces, symlinks, no execution', () => {
  const p = script('hello world', 'touch marker')
  symlinkSync(p, dir + '/alias')
  expect(directories(dir, ':.:./bin:' + dir)).not.toContain(dir)
  expect(find('pi', p)).toEqual([p])
  expect(find('pi', dir + '/alias')).toEqual([dir + '/alias'])
  expect(find('pi', dir)).toEqual([])
  const path = dir + '/regular'
  writeFileSync(path, 'no')
  expect(find('pi', path)).toEqual([])
  expect(existsSync(dir + '/marker')).toBeFalse()
  writeFileSync(p, '#!/usr/bin/env imaginary-runtime\n')
  expect(() => interpreter(p)).toThrow()
})
test('bounded doctor', async () => {
  const ok = script('ok', 'echo v0.3'),
    slow = script('slow', 'exec sleep 5'),
    fail = script('bad', 'exit 3')
  expect(await version(ok)).toBe('v0.3')
  expect(await version(fail)).toContain('失败')
  expect(await version(slow, 60)).toContain('超时')
})
test('receivers and command context', () => {
  expect(select('@codex,pi,codex', ['pi', 'codex'])).toEqual(['codex', 'pi'])
  expect(() => select('bad', ['pi'])).toThrow()
  expect(menu('native', '/', []).flat()).not.toContain('/sum')
  expect(menu('direct', '/s', [])[0][0]).toBe('/sum')
  expect(menu('busy', '/r', [])[0][0]).toBe('/resume')
  expect(menu('busy', '/', []).flat()).toContain('/cancel')
  for (const text of ['/Users/me', 'see /', '多行\n/pa'])
    expect(menu('native', text, [])).toHaveLength(0)
})
test('short panel selection, tab never dispatches, Ctrl+G retains text', () => {
  const sent: string[] = []
  const ui = new ConsoleUI({
    context: () => 'native',
    names: ['pi'],
    title: () => '测试',
    key: () => {},
    submit: (t) => sent.push(t),
  })
  Object.defineProperty(ui.terminal, 'rows', { value: 8 })
  ui.set('/pa')
  expect(ui.render(35).length).toBeLessThanOrEqual(8)
  ui.input('\t')
  expect(ui.editor.getText()).toBe('/pause')
  expect(sent).toHaveLength(0)
  ui.input('\x07')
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
test('fake Rex scoped paste, single enter, changed pid, pause during paste', async () => {
  const p = sleeper()
  try {
    save(dir + '/pi.pid', String(p.pid))
    const json = JSON.stringify({
      child: { user_id: process.getuid!(), pid: p.pid, name: 'pi' },
      foreground: { pid: p.pid },
      modes: [{ number: 2004, set: true }],
    })
    l.rex = script(
      'rex',
      'echo "$*" >> log\ncase "$1" in\n block) echo \'' +
        json +
        "';;\n capture) cat content;;\n send) cat > content;;\nesac",
    )
    save(dir + '/content', 'ready')
    const app = new Native(l)
    expect(await app.deliver('pi', 'abc\ndef', false)).toContain('已填入')
    expect(readFileSync(dir + '/content', 'utf8')).toBe('\x1b[200~abc\ndef\x1b[201~')
    expect(readFileSync(dir + '/log', 'utf8')).not.toContain('send-key')
    expect(await app.deliver('pi', '', true)).toContain('已按回车')
    await app.deliver('pi', '', true)
    const pending = app.deliver('pi', 'next', true)
    app.controls.pause()
    expect(await pending).toContain('未回车')
    app.controls.resume()
    save(dir + '/pi.pid', '9999999')
    expect(await app.deliver('pi', '', true)).toContain('未回车')
    expect(readFileSync(dir + '/log', 'utf8').match(/send-key -s s -b p enter/g)).toHaveLength(1)
  } finally {
    p.kill('SIGKILL')
    await p.exited
  }
})
const quiet = () => {}
test('parallel partial failure, retry immutable snapshot, summary and new', async () => {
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
  await a.handle('/new', quiet)
  expect(a.last).toBeUndefined()
  expect(a.history).toEqual({})
  expect(existsSync(dir + '/0003.md')).toBeTrue()
})
test('slow and fast, pause/resume, cancel with image, temporary file cleanup', async () => {
  l.config.agents = ['pi', 'omp']
  l.apps.pi = script('pi', 'cat >/dev/null;echo quick')
  l.apps.omp = script('omp', 'cat >/dev/null;exec sleep 30')
  const a = new Direct(l)
  writeFileSync(dir + '/photo.png', digit(7))
  const running = a.handle(dir + '/photo.png', quiet)
  for (let i = 0; i < 100 && !a.last?.answers.pi; i++) await Bun.sleep(30)
  try {
    expect(a.last?.answers.pi.body).toBe('quick')
    await a.handle('/pause', quiet)
    expect(a.controls?.held.size).toBe(1)
    await a.handle('/continue', quiet)
    expect(a.controls?.held.size).toBe(0)
    await a.handle('/stop', quiet)
  } finally {
    a.cancel()
    await running
  }
  expect(a.last?.answers.omp.body).toBe('已取消')
  expect(readdirSync(dir).filter((x) => x.startsWith('.tmp'))).toEqual([])
})
test('empty result, error cleanup, history caps and unknown agent', async () => {
  const a = new Direct(l)
  l.apps.pi = script('pi', 'cat >/dev/null')
  await a.handle('hello', quiet)
  expect(a.last?.answers.pi.body).toBe('未收到回答')
  await expect(a.handle('@unknown anything', quiet)).rejects.toThrow()
  expect(JSON.parse(history(Array(8).fill({ question: 'hi', answer: 'ok' })))).toHaveLength(6)
  expect(history([{ question: 'q', answer: 'a'.repeat(25000) }])).toHaveLength(24000)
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
      "import {directories} from './src/agents'; console.log(JSON.stringify(directories(process.env.HOME, process.env.TEST_BIN)))",
    ],
    { env: { ...process.env, HOME: realpathSync(dir), TEST_BIN: child } },
  )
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
    c = new Controls(l)
  try {
    save(dir + '/pi.pid', String(p.pid))
    const json = JSON.stringify({
      child: { pid: p.pid, user_id: process.getuid!(), name: 'pi' },
      foreground: { pid: p.pid },
    })
    l.rex = script('rex', "echo '" + json + "'")
    c.pause()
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
  writeFileSync(bin + '/council-next', '#!/bin/sh\nexit 17\n', { mode: 0o700 })
  const candidate = script('council-next', 'touch checked')
  const p = Bun.spawnSync([join(process.cwd(), 'install-next.sh'), '--binary', 'council-next'], {
    cwd: dir,
    env: { ...process.env, HOME: dir, PATH: bin + ':/usr/bin:/bin' },
  })
  expect(p.success).toBeTrue()
  expect(existsSync(dir + '/checked')).toBeTrue()
  expect(readFileSync(dir + '/.local/bin/council-next')).toEqual(readFileSync(candidate))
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

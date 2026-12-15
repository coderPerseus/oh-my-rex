import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Layout } from './storage'
import { info } from './rex'
export function nativePid(l: Layout, n: string) {
  const pid = Number(readFileSync(join(l.folder, n + '.pid'), 'utf8'))
  const { child, foreground } = info(l, l.panes[n], 'process')
  if (
    !pid ||
    child?.pid !== pid ||
    foreground?.pid !== pid ||
    child.user_id !== process.getuid!() ||
    ['sh', 'zsh', 'bash', 'fish', 'login'].includes(child.name)
  )
    throw Error('Agent 不在前台')
  return pid
}
export function identity(pid: number, requireRunning = false, native = true) {
  if (!Number.isSafeInteger(pid) || pid < 2 || pid === process.pid) throw Error('无法核验 PID')
  // A direct child can exec its actual CLI after starting under an interpreter.
  const fields = 'pgid=,uid=,stat=,lstart=' + (native ? ',comm=' : '')
  const r = Bun.spawnSync(['/bin/ps', '-o', fields, '-p', String(pid)])
  const [pgid, uid, status, ...start] = r.stdout.toString().trim().split(/\s+/)
  if (!r.success || Number(pgid) !== pid || Number(uid) !== process.getuid!() || !start.length)
    throw Error('进程组不符')
  if (requireRunning && /^[TZ]/.test(status)) throw Error('进程已停止')
  return start.join(' ')
}
type Group = { pid: number; id: string }
export class Controls {
  jobs = new Map<string, Group>()
  held = new Map<string, Group>()
  paused = false
  epoch = 0
  constructor(public layout?: Layout) {}
  group(n: string, requireRunning = false) {
    const g = this.jobs.get(n)
    const pid = this.layout ? nativePid(this.layout, n) : g?.pid
    if (!pid) throw Error('已结束')
    const id = identity(pid, requireRunning, !!this.layout)
    if (g && (g.pid !== pid || g.id !== id)) throw Error('进程已变化')
    return { pid, id }
  }
  register(n: string, pid: number) {
    this.jobs.set(n, { pid, id: identity(pid, false, false) })
    if (this.paused) this.stop(n)
  }
  remove(n: string) {
    this.jobs.delete(n)
    this.held.delete(n)
  }
  stop(n: string) {
    if (this.held.has(n)) return
    const g = this.group(n, true)
    process.kill(-g.pid, 'SIGSTOP')
    this.held.set(n, g)
  }
  pause() {
    this.epoch++
    const names = this.layout?.config.agents || [...this.jobs.keys()]
    const failed: string[] = []
    for (const n of names) {
      try {
        this.stop(n)
      } catch {
        failed.push(n)
      }
    }
    this.paused = this.held.size > 0 || (!this.layout && !names.length)
    if (!this.layout && !names.length) return '已暂停 · 等待继续后启动'
    return '已暂停 ' + this.held.size + (failed.length ? ' · 未暂停 ' + failed : '')
  }
  private wake?: () => void
  untilResumed() {
    return new Promise<void>((resolve) => {
      this.wake = resolve
    })
  }
  // Rex may have already removed the window during HUP. Only release groups
  // we stopped, after checking owner, group leader, start time and executable.
  releaseOnExit() {
    for (const g of this.held.values()) {
      try {
        if (identity(g.pid) === g.id) process.kill(-g.pid, 'SIGCONT')
      } catch {
        /* already exited */
      }
    }
    this.held.clear()
  }
  resume() {
    for (const [n, g] of this.held) {
      try {
        const now = this.group(n)
        if (now.pid === g.pid && now.id === g.id) process.kill(-g.pid, 'SIGCONT')
        this.held.delete(n)
      } catch {
        try {
          if (identity(g.pid, false, !!this.layout) !== g.id) this.held.delete(n)
        } catch {
          this.held.delete(n)
        }
      }
    }
    this.paused = this.held.size > 0
    if (!this.paused) {
      this.wake?.()
      this.wake = undefined
    }
    return this.paused ? '无法恢复 ' + [...this.held.keys()] : '已继续'
  }
  cancel() {
    this.epoch++
    for (const n of this.jobs.keys()) {
      try {
        process.kill(-this.group(n).pid, 'SIGKILL')
      } catch {}
    }
    this.resume()
  }
}
export function onExit(cleanup: () => void) {
  let done = false
  const finish = () => {
    if (!done) {
      done = true
      cleanup()
    }
  }
  process.on('exit', finish)
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const)
    process.on(sig, () => {
      finish()
      process.exit(0)
    })
}

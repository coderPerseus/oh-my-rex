import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Layout } from './storage'
import { getPaneInfo } from './rex/client'
import { currentUid } from './storage'

export async function nativePid(layout: Layout, name: string) {
  const pid = Number(readFileSync(join(layout.folder, name + '.pid'), 'utf8'))
  const { child, foreground } = await getPaneInfo(layout, layout.panes[name], 'process')
  if (
    !pid ||
    child?.pid !== pid ||
    foreground?.pid !== pid ||
    child.user_id !== currentUid() ||
    ['sh', 'zsh', 'bash', 'fish', 'login'].includes(child.name)
  )
    throw Error('Agent 不在前台')
  return pid
}

export function identity(pid: number, requireRunning = false, native = true) {
  if (!Number.isSafeInteger(pid) || pid < 2 || pid === process.pid) throw Error('无法核验 PID')
  const fields = 'pgid=,uid=,stat=,lstart=' + (native ? ',comm=' : '')
  const statusResult = Bun.spawnSync(['/bin/ps', '-o', fields, '-p', String(pid)])
  const [pgid, uid, status, ...start] = statusResult.stdout.toString().trim().split(/\s+/)
  if (!statusResult.success || Number(pgid) !== pid || Number(uid) !== currentUid() || !start.length)
    throw Error('进程组不符')
  if (requireRunning && /^[TZ]/.test(status)) throw Error('进程已停止')
  return start.join(' ')
}

type Group = { pid: number; id: string }

export class Controls {
  jobs = new Map<string, Group>()
  held = new Map<string, Group>()
  paused = false

  group(name: string, requireRunning = false) {
    const group = this.jobs.get(name)
    const pid = group?.pid
    if (!pid) throw Error('已结束')
    const id = identity(pid, requireRunning, false)
    if (group.id !== id) throw Error('进程已变化')
    return { pid, id }
  }

  register(name: string, pid: number) {
    this.jobs.set(name, { pid, id: identity(pid, false, false) })
    if (this.paused) this.stop(name)
  }

  remove(name: string) {
    this.jobs.delete(name)
    this.held.delete(name)
  }

  stop(name: string) {
    if (this.held.has(name)) return
    const group = this.group(name, true)
    process.kill(-group.pid, 'SIGSTOP')
    this.held.set(name, group)
  }

  pause() {
    const names = [...this.jobs.keys()]
    const failed: string[] = []
    for (const name of names) {
      try {
        this.stop(name)
      } catch {
        failed.push(name)
      }
    }
    this.paused = this.held.size > 0 || !names.length
    return { held: this.held.size, failed, waiting: !names.length }
  }
  private wake?: () => void
  untilResumed() {
    return new Promise<void>((resolve) => {
      this.wake = resolve
    })
  }

  resume() {
    for (const [name, group] of this.held) {
      try {
        const now = this.group(name)
        if (now.pid === group.pid && now.id === group.id) process.kill(-group.pid, 'SIGCONT')
        this.held.delete(name)
      } catch {
        try {
          if (identity(group.pid, false, false) !== group.id) this.held.delete(name)
        } catch {
          this.held.delete(name)
        }
      }
    }
    this.paused = this.held.size > 0
    if (!this.paused) {
      this.wake?.()
      this.wake = undefined
    }
    return { remaining: [...this.held.keys()] }
  }

  cancel() {
    for (const name of this.jobs.keys()) {
      try {
        process.kill(-this.group(name).pid, 'SIGKILL')
      } catch {}
    }
    this.resume()
  }
}

export class NativeControls {
  held = new Map<string, Group>()
  paused = false
  epoch = 0
  private queue = Promise.resolve()
  constructor(private layout: Layout) {}

  change(action: 'pause' | 'resume' | 'toggle') {
    if (action !== 'resume') this.epoch++
    const task = this.queue.then(async () => {
      const pause = action === 'pause' || (action === 'toggle' && !this.paused)
      if (pause) {
        this.paused = true
        const failed: string[] = []
        await Promise.all(
          this.layout.config.agents.map(async (name) => {
            if (this.held.has(name)) return
            try {
              const pid = await nativePid(this.layout, name)
              const id = identity(pid, true)
              process.kill(-pid, 'SIGSTOP')
              this.held.set(name, { pid, id })
            } catch {
              failed.push(name)
            }
          }),
        )
        this.paused = this.held.size > 0
        return { held: this.held.size, failed, waiting: false }
      }
      await Promise.all(
        [...this.held].map(async ([name, group]) => {
          try {
            const pid = await nativePid(this.layout, name)
            if (pid === group.pid && identity(pid) === group.id) process.kill(-pid, 'SIGCONT')
            this.held.delete(name)
          } catch {
            try {
              if (identity(group.pid) !== group.id) this.held.delete(name)
            } catch {
              this.held.delete(name)
            }
          }
        }),
      )
      this.paused = this.held.size > 0
      return { remaining: [...this.held.keys()] }
    })
    this.queue = task.then(() => {})
    return task
  }

  releaseOnExit() {
    for (const group of this.held.values()) {
      try {
        if (identity(group.pid) === group.id) process.kill(-group.pid, 'SIGCONT')
      } catch {}
    }
    this.held.clear()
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

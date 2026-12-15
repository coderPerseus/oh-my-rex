import type { Layout } from '../storage'
import { rexLimits } from '../limits'

type ProcessInfo = {
  child?: { pid: number; user_id: number; name: string }
  foreground?: { pid: number }
}

type PaneInfo = { process: ProcessInfo; modes: { modes: { number: number; set: boolean }[] } }

export async function runRexCommand(executable: string, args: string[], input?: string) {
  const child = Bun.spawn([executable, ...args], {
    stdin: input === undefined ? 'ignore' : Buffer.from(input),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: rexLimits.timeoutMs,
    killSignal: 'SIGKILL',
  })
  const [code, output, error] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  if (code !== 0) throw Error(error.trim() || 'Rex 无响应 · ' + args[0])
  return output.trim()
}

export function paneTarget(layout: Layout, block: string) {
  return ['-s', layout.session, '-b', block]
}

export async function getPaneInfo<M extends keyof PaneInfo>(
  layout: Layout,
  block: string,
  method: M,
): Promise<PaneInfo[M]> {
  const output = await runRexCommand(layout.rex, [
    'block',
    'call',
    ...paneTarget(layout, block),
    method,
    '{}',
  ])
  return JSON.parse(output)
}

import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { save, read, type Layout } from '../src/storage'
const shim = String.raw`
import {writeFileSync,appendFileSync,existsSync} from 'node:fs'
const [action,...args]=process.argv.slice(2)
const root=process.env.HOME
const folder=args[args.indexOf('bar')+1]
appendFileSync(root+'/calls',JSON.stringify([action,...args])+'\n')
if(action==='new'){
 writeFileSync(folder+'/verified.json','{}')
 writeFileSync(folder+'/ready.json','[1]')
 console.log(JSON.stringify({session_id:existsSync(root+'/fail')?'failed-session':'next',initial_windows:[{window_id:'window',block_ids:['bar1']}]}))
}
if(action==='split'){
 if(existsSync(root+'/fail'))process.exit(3)
 console.log(JSON.stringify({block_ids:['panel']}))
}
if(action==='block'&&args[0]==='call')console.log(JSON.stringify({child:{pid:1}}))
`

test('CLI to mock Rex: legacy config, current reuse and scoped cleanup on failure', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'council-e2e-'))
  try {
    const old = join(tmp, '.config/rex-council/config.json')
    const app = join(tmp, 'mock-cli')
    save(old, { agents: ['pi'], mode: 'direct', models: { pi: 'provider/model' } })
    writeFileSync(app, '#!/bin/sh\nexit 0\n', { mode: 0o700 })
    writeFileSync(join(tmp, 'rex'), '#!' + process.execPath + '\n' + shim, { mode: 0o700 })
    const run = (...args: string[]) =>
      Bun.spawnSync([process.execPath, 'src/cli.ts', ...args], {
        env: { ...process.env, REX_BLOCK: '', HOME: tmp, PATH: tmp + ':/usr/bin:/bin' },
      })
    expect(run('--path', 'pi=' + app, '--save').exitCode).toBe(0)
    expect(run().exitCode).toBe(0)
    const current = join(tmp, '.local/share/rex-council-next/current.json'),
      layout = read<Layout>(current)
    expect(layout.config.models.pi).toBe('provider/model')
    expect(layout.panes.pi).toBe('panel')
    expect(run().exitCode).toBe(0)
    expect(readFileSync(join(tmp, 'calls'), 'utf8').match(/^\["new"/gm)).toHaveLength(1)
    save(join(tmp, 'fail'), 'true')
    expect(run('--new').exitCode).toBe(1)
    const calls = readFileSync(join(tmp, 'calls'), 'utf8')
    expect(calls).toContain('["block","rename","-s","next","bar1","提问"]')
    expect(calls).toContain('["session","kill","failed-session"]')
    expect(calls).not.toContain('["session","kill","next"]')
    expect(read(current)).toEqual(layout)
    expect(existsSync(join(tmp, '.local/share/rex-council/current.json'))).toBeFalse()
    expect(readFileSync(old, 'utf8')).not.toContain('paths')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}, 20000)

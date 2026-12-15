import { describe, expect, test } from 'bun:test'
import { parseCli as parse } from '../src/cli'
import { attachmentLimits, historyLimits } from '../src/limits'
import { readFileSync } from 'node:fs'
import { commands, menu, resolveCommand } from '../src/commands/registry'

function parseCli(argv: string[]) {
  return parse(argv, () => ({ mode: 'direct', agents: ['pi'], models: {}, paths: {} }))
}

describe('CLI compatibility', () => {
  for (const [mode, args] of [
    ['send', ['tun', '.']],
    ['draft', ['tui', '--draft', '.']],
    ['direct', ['direct', '.']],
    ['draft', ['--fill', '.']],
  ] as const) {
    test(args.join(' '), () => {
      const argv = [...args]
      const result = parseCli(argv)
      expect(result.config?.mode).toBe(mode)
      expect(result.dir).toBe('.')
      expect(argv).toEqual([...args])
    })
  }

  test('contradictory explicit modes fail', () => {
    expect(() => parseCli(['--direct', '--send'])).toThrow('一种模式')
  })
  test('model and executable overrides retain embedded equals and spaces', () => {
    const { config } = parseCli([
      '--agents',
      'pi',
      '--model',
      'pi=vendor/id=a',
      '--path',
      'pi=/Apps/CLI Folder/pi',
    ])
    expect(config?.models.pi).toBe('vendor/id=a')
    expect(config?.paths.pi).toBe('/Apps/CLI Folder/pi')
  })
})

test('every visible command resolves in the matching mode', () => {
  for (const context of ['busy', 'native', 'direct'] as const) {
    const rows = menu(context, '/', [])
    expect(rows).toHaveLength(Object.keys(commands[context]).length)
    for (const [name] of rows) expect(name.slice(1)).toBe(resolveCommand(context, name)?.name ?? '')
  }
})

test('published limits agree with the runtime', () => {
  const doc = readFileSync('NEXT.md', 'utf8')
  const a = attachmentLimits
  for (const phrase of [
    '最近 ' + historyLimits.rounds + ' 轮、最多 ' + historyLimits.characters + ' 字符',
    '单个 ' + a.textMiB + ' MiB、' + a.perFile + ' 字',
    '合计 ' + a.files + ' 文件、' + a.characters + ' 字',
    '最多 ' + a.images + ' 张、每张 ' + a.imageMiB + ' MiB',
    '文档上限 ' + a.documentMiB + ' MiB',
    '前 ' + a.pages + ' 页',
    '前 ' + a.rows + ' 行 × ' + a.columns + ' 列',
  ])
    expect(doc).toContain(phrase)
})

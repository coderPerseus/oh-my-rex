import { test, expect, beforeEach, afterEach } from 'bun:test'
import { writeFileSync, mkdtempSync, rmSync, symlinkSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { Bundle } from '../src/files'
import { documentText } from '../src/documents'
import { prepareInvocation } from '../src/agents/registry'
import { digit } from './digits'
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rex-check-'))
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

function file(name: string, text: string | Buffer) {
  const path = join(dir, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}

function zip(name: string, data: Record<string, string>) {
  for (const [key, s] of Object.entries(data)) file(key, s)
  execFileSync('/usr/bin/zip', ['-q', name, ...Object.keys(data)], { cwd: dir })
  return join(dir, name)
}

test('mixed Finder, quoted, escaped and nested immutable snapshots', async () => {
  const a = file('带 空格.md', 'hello')
  file('src/a/b.ts', 'world')
  for (const path of [a, a.replace(' ', '\\ '), '"' + a + '"']) {
    const b = new Bundle()
    await b.parse(path)
    expect(Object.values(b.files)).toEqual(['hello'])
  }
  const b = new Bundle()
  await b.parse('分析 "' + a + '" 和 @' + dir + '/src')
  writeFileSync(a, 'changed')
  expect(Object.values(b.files)).toEqual(['hello', 'world'])
  expect(b.context()).not.toContain('changed')
})

test('ignored, hidden, generated, credentials, symlinks and missing', async () => {
  execFileSync('/usr/bin/git', ['init', '-q', dir])
  file('.gitignore', 'local.txt\n')
  const skip = [
    'local.txt',
    '.env',
    'secrets.json',
    'dist/out',
    'node_modules/x',
    'id_rsa',
    'private.key',
  ]
  for (const n of skip) file(n, 'hidden')
  file('leak.txt', 'password="example123456"')
  symlinkSync(file('ok.txt', 'read me'), join(dir, 'link'))
  const b = new Bundle()
  await b.parse(dir)
  expect(Object.values(b.files)).toEqual(['read me'])
  for (const n of skip.slice(1)) await expect(new Bundle().parse(join(dir, n))).rejects.toThrow('已过滤')
  for (const [name, reason] of [
    ['local.txt', 'Git 忽略'],
    ['leak.txt', '疑似包含凭证'],
    ['link', '符号链接'],
    ['missing.txt', '找不到'],
  ])
    await expect(new Bundle().parse(join(dir, name))).rejects.toThrow(reason)
})

test('character and count budgets', async () => {
  for (let i = 0; i < 9; i++) file('long/' + i + '.txt', '🐌'.repeat(24001))
  for (let i = 0; i < 45; i++) file('small/' + i + '.md', 'ok')
  const b = new Bundle()
  await b.parse(dir + '/long')
  expect([b.size, b.limited]).toEqual([80000, true])
  expect(b.context()).toContain('已截断')
  expect(Array.from(Object.values(b.files)[0].split('\n')[0])).toHaveLength(24000)
  const s = new Bundle()
  await s.parse(dir + '/small')
  expect(Object.keys(s.files)).toHaveLength(40)
})

test('xlsx visible, shared, inline, cached, limits', async () => {
  const path = zip('book.xlsx', {
    'xl/workbook.xml':
      '<workbook><sheet r:id="one" name="main"/><sheet state="hidden" r:id="two" name="private"/></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="one" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="two" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>first</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<sheet><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><f>hidden</f><v>734</v></c><c r="C1" t="inlineStr"><is><t>abc</t></is></c><c r="AY1"><v>999</v></c></row><row r="201"><c><v>999</v></c></row></sheet>',
    'xl/worksheets/sheet2.xml': '<sheet><row><c><v>private</v></c></row></sheet>',
  })
  const b = new Bundle()
  await b.parse(path)
  expect(Object.values(b.files)[0]).toBe('工作表 main\nfirst\t734\tabc')
})

test('office slides and paragraphs', async () => {
  for (const [ext, key] of [
    ['docx', 'word/document.xml'],
    ['pptx', 'ppt/slides/slide1.xml'],
  ]) {
    const b = new Bundle()
    await b.parse(zip('sample.' + ext, { [key]: '<p xmlns="urn:sample"><t>testing</t></p>' }))
    expect(b.context()).toContain('testing')
  }
})

test('malformed archive', async () => {
  await expect(new Bundle().parse(file('bad.xlsx', 'xxx'))).rejects.toThrow('文档无法解析')
})

test('rejects DTD before parsing office text', async () => {
  const path = zip('xml.docx', { 'word/document.xml': '<!DOCTYPE foo><p><t>no</t></p>' })
  await expect(new Bundle().parse(path)).rejects.toThrow('禁止 DTD')
})

test('office expansion budget covers spreadsheet metadata', async () => {
  for (const path of [
    zip('large.docx', { 'word/document.xml': 'x'.repeat(16000001) }),
    zip('big.xlsx', { junk: 'x'.repeat(32000001) }),
  ])
    await expect(new Bundle().parse(path)).rejects.toThrow('解压过大')
})

test('PDF unavailable and failed parser return distinct errors', async () => {
  const p = file('empty.pdf', 'not pdf')
  await expect(documentText(p, '.pdf', '')).rejects.toThrow('poppler')
  await expect(documentText(p, '.pdf', '/usr/bin/false')).rejects.toThrow('PDF 无法解析')
})

test('blank text is not an attachment', async () => {
  await expect(new Bundle().parse(file('blank.txt', '   '))).rejects.toThrow('没有可读取的文字')
})

test('URLs remain text', async () => {
  const q = '说明 https://example.com/main.py 的作用'
  expect(await new Bundle().parse(q)).toBe(q)
})

test('binary, non UTF-8 and oversized files fail for the expected reason', async () => {
  await expect(new Bundle().parse(file('bad.bin', 'abc\0bad'))).rejects.toThrow('二进制')
  await expect(new Bundle().parse(file('bad.txt', Buffer.from([255])))).rejects.toThrow(TypeError)
  await expect(new Bundle().parse(file('large.txt', 'a'.repeat(2097153)))).rejects.toThrow('2 MiB')
})

test('PNG bytes, order and adapters', async () => {
  const paths = [file('a.png', digit(7)), file('b.png', digit(2))]
  const b = new Bundle()
  expect(await b.parse(paths.join(' '))).toBe('【图1】 【图2】')
  expect(b.images.map((x) => x.data)).toEqual([digit(7), digit(2)])
  const prepare = (name: string) =>
    prepareInvocation(name, name, undefined, { prompt: 'hello', images: paths, output: dir + '/result' })
  const claude = prepare('claude')
  expect(claude.command.slice(-4)).toEqual([
    '--no-session-persistence',
    '--verbose',
    '--input-format',
    'stream-json',
  ])
  const content = JSON.parse(claude.stdin).message.content
  expect(content.slice(0, 2).map((entry: { source: { data: string } }) => entry.source.data)).toEqual(
    b.images.map((x) => x.data.toString('base64')),
  )
  expect(content[2]).toEqual({ type: 'text', text: 'hello' })
  expect(claude.result('{"type":"event"}\n{"type":"result","result":"ok"}\n')).toBe('ok')
  expect(() => claude.result('{"type":"result","is_error":true}')).toThrow('图片处理失败')
  for (const name of ['pi', 'omp'])
    expect(prepare(name).command.slice(-2)).toEqual(paths.map((path) => '@' + path))
  const codex = prepare('codex')
  expect(codex.command.slice(-7)).toEqual(['-o', dir + '/result', '-i', paths[0], '-i', paths[1], '-'])
  file('result', 'from file')
  expect(codex.result('diagnostics')).toBe('from file')
})

test('image count and byte limits', async () => {
  const paths = [file('a.png', digit(7))]
  await expect(new Bundle().parse(Array(9).fill(paths[0]).join(' '))).rejects.toThrow('8 张')
  await expect(new Bundle().parse(file('big.png', Buffer.alloc(5242881)))).rejects.toThrow('5 MiB')
})

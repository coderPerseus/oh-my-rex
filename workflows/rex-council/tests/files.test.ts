import { test, expect, beforeEach, afterEach } from 'bun:test'
import { writeFileSync, mkdtempSync, rmSync, symlinkSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { Bundle } from '../src/files'
import { documentText } from '../src/documents'
import { input } from '../src/direct'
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
  for (const n of [...skip, 'leak.txt', 'link', 'missing.txt'])
    await expect(new Bundle().parse(join(dir, n))).rejects.toThrow()
})
test('character and count budgets', async () => {
  for (let i = 0; i < 9; i++) file('long/' + i + '.txt', '🐌'.repeat(24001))
  for (let i = 0; i < 45; i++) file('small/' + i + '.md', 'ok')
  const b = new Bundle()
  await b.parse(dir + '/long')
  expect([b.size, b.limited]).toEqual([80000, true])
  expect(b.context()).toContain('已截断')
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
test('corrupt, DTD and decompression budget', async () => {
  for (const p of [
    file('bad.xlsx', 'xxx'),
    zip('xml.docx', { 'word/document.xml': '<!DOCTYPE foo><p><t>no</t></p>' }),
    zip('large.docx', { 'word/document.xml': 'x'.repeat(16000001) }),
    zip('big.xlsx', { junk: 'x'.repeat(32000001) }),
  ]) {
    await expect(new Bundle().parse(p)).rejects.toThrow('文档无法解析')
  }
})
test('pdf missing parser, invalid, blank', async () => {
  const p = file('empty.pdf', 'not pdf')
  await expect(documentText(p, '.pdf', '')).rejects.toThrow('poppler')
  await expect(documentText(p, '.pdf', '/usr/bin/false')).rejects.toThrow()
  expect(await documentText(p, '.pdf', '/usr/bin/true')).toBe('')
})
test('ordinary URL and binary, oversized files', async () => {
  const q = '说明 https://example.com/main.py 的作用'
  expect(await new Bundle().parse(q)).toBe(q)
  for (const data of ['abc\0bad', Buffer.from([255]), 'a'.repeat(2097153)])
    await expect(new Bundle().parse(file('bad.bin', data))).rejects.toThrow()
})
test('PNG bytes, order and adapters', async () => {
  const paths = [file('a.png', digit(7)), file('b.png', digit(2))]
  const b = new Bundle()
  expect(await b.parse(paths.join(' '))).toBe('【图1】 【图2】')
  expect(b.images.map((x) => x.data)).toEqual([digit(7), digit(2)])
  const content = JSON.parse(input('claude', ['--output-format', 'text'], 'hello', paths)).message
    .content
  expect(content.slice(0, 2).map((v: { source: { data: string } }) => v.source.data)).toEqual(
    b.images.map((x) => x.data.toString('base64')),
  )
  for (const name of ['pi', 'omp', 'codex']) {
    const cmd = name === 'codex' ? ['-'] : []
    input(name, cmd, 'hello', paths)
    expect(cmd).toEqual(
      name === 'codex' ? ['-i', paths[0], '-i', paths[1], '-'] : paths.map((p) => '@' + p),
    )
  }
  await expect(new Bundle().parse(Array(9).fill(paths[0]).join(' '))).rejects.toThrow('8 张')
  await expect(new Bundle().parse(file('big.png', Buffer.alloc(5242881)))).rejects.toThrow()
})

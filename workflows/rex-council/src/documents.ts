import { openPromise } from 'yauzl'
import { SaxesParser } from 'saxes'
import { posix } from 'node:path'
import { findExecutables } from './agents/discovery'
import { attachmentLimits as limits } from './limits'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

async function parts(path: string, ext: string) {
  const sheet = ext === '.xlsx'
  let budget = sheet ? limits.spreadsheetBytes : limits.officeBytes
  let wanted = /^ppt\/slides\/slide\d+\.xml$/
  if (sheet)
    wanted = /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/
  if (ext === '.docx') wanted = /^word\/document\.xml$/
  const result = new Map<string, string>()
  const zip = await openPromise(path, { lazyEntries: true, autoClose: false })
  try {
    if (zip.entryCount > limits.entries) throw Error('文档条目过多')
    for await (const entry of zip.eachEntry()) {
      const key = entry.fileName
      if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000 || entry.isEncrypted())
        throw Error('不支持链接或加密文件')
      if (!sheet && !wanted.test(key)) continue
      if (entry.uncompressedSize > budget) throw Error('文档解压过大')
      if (!wanted.test(key)) {
        budget -= entry.uncompressedSize
        continue
      }
      if (result.has(key)) throw Error('文档条目重复')
      const stream = await zip.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      for await (const chunk of stream) {
        budget -= chunk.length
        if (budget < 0) throw Error('文档解压过大')
        chunks.push(chunk)
      }
      result.set(key, new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    }
  } finally {
    zip.close()
  }
  return result
}

function xml(
  data: string | undefined,
  open: (tag: string, attr: Record<string, string>) => void,
  close?: (tag: string) => void,
  text?: (value: string) => void,
) {
  if (!data) throw Error('文档缺少内容')
  const p = new SaxesParser()
  const local = (n: string) => n.split(':').pop()!
  p.on('doctype', () => {
    throw Error('文档禁止 DTD')
  })
  p.on('opentag', (t) => open(local(t.name), t.attributes))
  p.on('closetag', (t) => close?.(local(t.name)))
  if (text) {
    p.on('text', text)
    p.on('cdata', text)
  }
  p.write(data).close()
}

function workbook(files: Map<string, string>) {
  const links = new Map<string, string>(),
    sheets = new Map<string, string>(),
    shared: string[] = [],
    lines: string[] = []
  xml(files.get('xl/_rels/workbook.xml.rels'), (t, a) => {
    if (t === 'Relationship' && a.TargetMode !== 'External')
      links.set(a.Id, posix.resolve('/xl', a.Target).slice(1))
  })
  xml(files.get('xl/workbook.xml'), (t, a) => {
    if (t === 'sheet' && (!a.state || a.state === 'visible')) sheets.set(a['r:id'], a.name)
  })
  let reading = false,
    val = ''
  if (files.has('xl/sharedStrings.xml'))
    xml(
      files.get('xl/sharedStrings.xml'),
      (t) => {
        if (t === 'si') val = ''
        if (t === 't') reading = true
      },
      (t) => {
        if (t === 'si') shared.push(val)
        if (t === 't') reading = false
      },
      (s) => {
        if (reading) val += s
      },
    )
  for (const [key, label] of sheets) {
    let row: string[] = [],
      r = 0,
      col = 0,
      type = '',
      hasData = false
    xml(
      files.get(links.get(key)!),
      (t, a) => {
        if (t === 'row') {
          row = []
          r = Number(a.r || r + 1)
          col = 0
        }
        if (t === 'c') {
          col = a.r
            ? [...a.r.replace(/\d/g, '')].reduce((v, c) => v * 26 + c.charCodeAt(0) - 64, 0)
            : col + 1
          type = a.t
          val = ''
        }
        if (t === 'v' || (t === 't' && type === 'inlineStr')) reading = true
      },
      (t) => {
        if (t === 'v' || t === 't') reading = false
        if (t === 'c' && r > 0 && r <= limits.rows && col >= 1 && col <= limits.columns && val)
          row[col - 1] = type === 's' ? shared[Number(val)] || '' : val
        if (t === 'row' && row.length) {
          if (!hasData) lines.push('工作表 ' + label)
          hasData = true
          lines.push(row.join('\t'))
        }
      },
      (s) => {
        if (reading) val += s
      },
    )
  }
  return lines.join('\n')
}

export async function documentText(path: string, ext: string, pdf = findExecutables('pdftotext')[0]) {
  if (ext === '.pdf') {
    if (!pdf) throw Error('PDF 需要 poppler 的 pdftotext')
    try {
      return (
        await promisify(execFile)(pdf, ['-f', '1', '-l', String(limits.pages), '-layout', path, '-'], {
          timeout: limits.pdfTimeoutMs,
          maxBuffer: limits.pdfBytes,
        })
      ).stdout
    } catch {
      throw Error('PDF 无法解析')
    }
  }
  try {
    const files = await parts(path, ext)
    if (ext === '.xlsx') return workbook(files)
    let output = '',
      reading = false
    for (const k of [...files.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
      xml(
        files.get(k),
        (t) => {
          if (t === 't') reading = true
        },
        (t) => {
          if (t === 'p') output += '\n'
          if (t === 't') reading = false
        },
        (s) => {
          if (reading) output += s
        },
      )
    }
    return output
  } catch (e) {
    throw Error('文档无法解析 · ' + (e instanceof Error ? e.message : 'ZIP'))
  }
}

import { menu, resolveCommand, type Context } from './commands/registry'
import {
  Editor,
  ProcessTerminal,
  TuiMainScreen,
  matchesKey,
  isKeyRelease,
  truncateToWidth,
  CURSOR_MARKER,
  Markdown,
  type MarkdownTheme,
} from '@earendil-works/pi-tui'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'

export function controlMessage(
  result: { held: number; failed: string[]; waiting: boolean } | { remaining: string[] },
) {
  if ('remaining' in result) return result.remaining.length ? '无法恢复 ' + result.remaining : '已继续'
  if (result.waiting) return '已暂停 · 等待继续后启动'
  return '已暂停 ' + result.held + (result.failed.length ? ' · 未暂停 ' + result.failed : '')
}

export function completePath(text: string) {
  const part = text.match(/(?:^|\s)@?((?:~\/|\.{1,2}\/|\/)(?:\\.|[^\s])*)$/)?.[1]
  if (!part) return
  const path = part.replace(/^~\//, homedir() + '/').replace(/\\(.)/g, '$1')
  const i = path.lastIndexOf('/') + 1,
    base = path.slice(i)
  try {
    const files = readdirSync(path.slice(0, i), { withFileTypes: true }).filter(
      (f) =>
        f.name.startsWith(base) &&
        !f.name.startsWith('.') &&
        !f.isSymbolicLink() &&
        !/[\x00-\x1f]/.test(f.name),
    )
    if (!files.length) return
    let common = files[0].name
    for (const f of files) while (!f.name.startsWith(common)) common = common.slice(0, -1)
    const suffix =
      common.slice(base.length).replace(/([\s\\])/g, '\\$1') +
      (files.length === 1 && files[0].isDirectory() ? '/' : '')
    return {
      suffix,
      hint: files
        .slice(0, 6)
        .map((f) => f.name)
        .join('  '),
    }
  } catch {
    return
  }
}
const tint = (code: string) => (s: string) => '\x1b[' + code + 'm' + s + '\x1b[0m'
const mint = tint('1;36'),
  quiet = tint('2'),
  gold = tint('1;33'),
  bold = tint('1')
const theme: MarkdownTheme = {
  heading: mint,
  link: mint,
  linkUrl: quiet,
  code: gold,
  codeBlock: (s) => s,
  codeBlockBorder: quiet,
  quote: quiet,
  quoteBorder: quiet,
  hr: quiet,
  listBullet: mint,
  bold,
  italic: tint('3'),
  strikethrough: tint('9'),
  underline: tint('4'),
}

export function markdown(text: string, width: number) {
  return new Markdown(text, 0, 0, theme).render(Math.max(10, width)).join('\n')
}

export type Action = 'pause' | 'resume' | 'toggle' | 'interrupt'

export interface Handler {
  context: () => Context
  title: () => string
  names: string[]
  key: (key: Action) => void
  submit: (text: string) => void
}

type Choice = { id: string; label: string; disabled?: boolean }

type Picker = {
  title: string
  choices: Choice[]
  selected: Set<string>
  at: number
  multi: boolean
  finish: (items: string[] | null) => void
}
const keyTheme = {
  borderColor: quiet,
  selectList: {
    selectedPrefix: mint,
    selectedText: mint,
    description: quiet,
    scrollInfo: quiet,
    noMatch: gold,
  },
}

export class ConsoleUI {
  terminal = new ProcessTerminal()
  tui = new TuiMainScreen(this.terminal, true)
  editor = new Editor(this.tui, keyTheme, { paddingX: 1 })
  note = ''
  picker?: Picker
  index = -1
  hidden = false
  started = false
  constructor(public handler: Handler) {
    this.editor.onChange = () => {
      this.index = -1
      this.hidden = false
    }
    this.editor.onSubmit = (text) => {
      if (text) {
        this.editor.addToHistory(text)
        handler.submit(text)
      }
    }
    this.tui.addChild({ render: (w) => this.render(w), invalidate: () => this.editor.invalidate() })
    this.tui.setFocus(this.editor)
    this.tui.addInputListener((data) => {
      if (isKeyRelease(data) || this.input(data)) {
        this.refresh()
        return { consume: true }
      }
    })
  }

  start() {
    this.started = true
    this.tui.start()
  }

  stop() {
    if (this.started) {
      this.started = false
      this.tui.stop()
    }
  }

  refresh(note?: string) {
    if (note !== undefined) this.note = note
    if (this.started) this.tui.requestRender()
  }

  set(text: string) {
    this.editor.setText(text)
    this.index = -1
    this.hidden = false
    this.refresh()
  }

  choose(title: string, choices: Choice[], initial: string[], multi: boolean) {
    return new Promise<string[] | null>((finish) => {
      this.picker = {
        title,
        choices,
        selected: new Set(initial),
        at: multi
          ? 0
          : Math.max(
              0,
              choices.findIndex((c) => initial.includes(c.id)),
            ),
        multi,
        finish,
      }
      this.refresh()
    })
  }

  suggestions() {
    return this.hidden ? [] : menu(this.handler.context(), this.editor.getText(), this.handler.names)
  }

  input(data: string) {
    const picker = this.picker
    const up = matchesKey(data, 'up'),
      down = matchesKey(data, 'down'),
      esc = matchesKey(data, 'escape'),
      enter = matchesKey(data, 'enter'),
      cancel = matchesKey(data, 'ctrl+c')
    if (picker) {
      const length = picker.choices.length
      if (up || down) picker.at = (picker.at + (up ? -1 : 1) + length) % length
      const choice = picker.choices[picker.at]
      if (data === ' ' && picker.multi && !choice.disabled) {
        if (!picker.selected.delete(choice.id)) picker.selected.add(choice.id)
      }
      if (esc || cancel) {
        this.picker = undefined
        picker.finish(null)
      }
      if (enter) {
        let ids: string[] = []
        if (picker.multi)
          ids = picker.choices
            .filter((item) => !item.disabled && picker.selected.has(item.id))
            .map((item) => item.id)
        else if (!choice.disabled) ids = [choice.id]
        if (ids.length) {
          this.picker = undefined
          picker.finish(ids)
        }
      }
      return true
    }
    for (const [key, action] of [
      ['f6', 'pause'],
      ['f7', 'resume'],
      ['ctrl+g', 'toggle'],
      ['ctrl+c', 'interrupt'],
    ] as const) {
      if (matchesKey(data, key)) {
        if (cancel) this.set('')
        this.handler.key(action)
        return true
      }
    }
    if (matchesKey(data, 'shift+enter') || matchesKey(data, 'alt+enter')) {
      this.editor.insertTextAtCursor('\n')
      return true
    }
    const items = this.suggestions()
    if (!items.length) {
      if (matchesKey(data, 'tab')) {
        const { line, col } = this.editor.getCursor()
        const match = completePath(this.editor.getLines()[line].slice(0, col))
        if (match) {
          if (match.suffix) this.editor.insertTextAtCursor(match.suffix)
          this.refresh(match.hint)
          return true
        }
      }
      return false
    }
    if (esc) {
      this.hidden = true
      return true
    }
    if (up || down) {
      if (this.index < 0) this.index = up ? items.length - 1 : 0
      else this.index = (this.index + (up ? -1 : 1) + items.length) % items.length
      return true
    }
    if (matchesKey(data, 'tab') || (enter && this.index >= 0)) {
      const value = items[Math.max(0, this.index)][0]
      const needsArg =
        value.startsWith('@') ||
        resolveCommand(this.handler.context(), value)?.spec.argument === 'required'
      if (!enter || needsArg) this.set(value + (needsArg ? ' ' : ''))
      else {
        this.set('')
        this.editor.addToHistory(value)
        this.handler.submit(value)
      }
      return true
    }
    const text = this.editor.getText()
    if (enter && text.startsWith('@') && items.some(([command]) => command === text)) {
      this.set(text + ' ')
      return true
    }
    if (enter && !items.some(([command]) => command === text)) {
      this.index = 0
      return true
    }
    return false
  }

  render(width: number) {
    const h = Math.max(3, this.terminal.rows - 1)
    const line = (s: string) => truncateToWidth(s, Math.max(width - 1, 1))
    const picker = this.picker
    if (picker) {
      const count = Math.max(1, h - 2),
        first = Math.max(0, picker.at - count + 1)
      return [
        mint(' ' + picker.title),
        ...picker.choices.slice(first, first + count).map((choice, j) => {
          const on = first + j === picker.at
          const marker = picker.selected.has(choice.id) ? '[✓] ' : '[ ] '
          const label = (on ? ' › ' : '   ') + (picker.multi ? marker : '') + choice.label
          if (choice.disabled) return quiet(label)
          return on ? mint(label) : label
        }),
        quiet(' ↑↓ 移动  ' + (picker.multi ? '空格多选  ' : '') + 'Enter 确定  Esc 返回'),
      ].map(line)
    }
    const items = this.suggestions()
    const compact = h <= 8
    const rows = this.editor.render(Math.max(4, width))
    const max = Math.max(1, h - 2 - (items.length ? 3 : 0))
    const body = rows.length > max ? rows.slice(1, -1) : rows
    const cursor = Math.max(
      0,
      body.findIndex((x) => x.includes(CURSOR_MARKER)),
    )
    const start = Math.max(0, cursor - max + 1)
    const page = body.slice(start, start + max)
    const count = Math.max(0, Math.min(6, h - page.length - 2))
    const first = Math.max(0, this.index - count + 1)
    const choices = items.slice(first, first + count).map(([cmd, hint], i) => {
      const on = i + first === this.index
      return line((on ? mint : bold)((on ? ' › ' : '   ') + cmd.padEnd(12)) + quiet(hint))
    })
    const footer = items.length
      ? ' ↑↓ 选择   Tab 补全   Enter 确定   Esc 收起'
      : this.note || ' / 命令    F6 暂停    F7 继续    Ctrl+G 切换'
    const title = this.handler.title()
    return [
      line((title.includes('暂停') ? gold : mint)(' ' + title)),
      ...page,
      ...choices,
      line((compact ? quiet : mint)(footer)),
    ].slice(0, h)
  }
}

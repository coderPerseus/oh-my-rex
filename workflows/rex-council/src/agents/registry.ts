import { existsSync, readFileSync, writeFileSync } from 'node:fs'

type Request = { prompt: string; images: string[]; output: string }

type Invocation = { args: string[]; stdin: string; result?: (stdout: string) => string }

type Adapter = {
  title: string
  flags: string[]
  subcommand?: string
  prepare: (request: Request) => Invocation
}

function withImagePaths({ prompt, images }: Request) {
  if (!images.length) return prompt
  return prompt + '\n请用工具按顺序读取图片：\n' + images.join('\n')
}

function piRequest({ prompt, images }: Request): Invocation {
  return { args: ['-p', '--no-session', ...images.map((path) => '@' + path)], stdin: prompt }
}

function claudeRequest({ prompt, images }: Request): Invocation {
  if (!images.length)
    return { args: ['-p', '--output-format', 'text', '--no-session-persistence'], stdin: prompt }
  const content = images.map((path) => ({
    type: 'image',
    source: {
      type: 'base64',
      media_type: 'image/' + path.split('.').pop(),
      data: readFileSync(path).toString('base64'),
    },
  }))
  const message = { role: 'user', content: [...content, { type: 'text', text: prompt }] }
  return {
    args: [
      '-p',
      '--output-format',
      'stream-json',
      '--no-session-persistence',
      '--verbose',
      '--input-format',
      'stream-json',
    ],
    stdin: JSON.stringify({ type: 'user', message }) + '\n',
    result(stdout) {
      const last = JSON.parse(stdout.trim().split('\n').at(-1) || '{}')
      if (last.type !== 'result' || last.is_error) throw Error('图片处理失败')
      return last.result || ''
    },
  }
}

export const agents: Record<string, Adapter> = {
  claude: { title: 'Claude Code', flags: ['--dangerously-skip-permissions'], prepare: claudeRequest },
  codex: {
    title: 'Codex',
    subcommand: 'exec',
    flags: ['--dangerously-bypass-approvals-and-sandbox', '--dangerously-bypass-hook-trust'],
    prepare({ prompt, images, output }) {
      return {
        args: [
          '--ephemeral',
          '--skip-git-repo-check',
          '-o',
          output,
          ...images.flatMap((path) => ['-i', path]),
          '-',
        ],
        stdin: prompt,
        result: () => (existsSync(output) ? readFileSync(output, 'utf8') : ''),
      }
    },
  },
  pi: { title: 'Pi', flags: ['--approve'], prepare: piRequest },
  omp: { title: 'Oh My Pi', flags: ['--auto-approve', '--approval-mode=yolo'], prepare: piRequest },
  gemini: {
    title: 'Gemini',
    flags: ['--yolo', '--skip-trust'],
    prepare: (request) => ({ args: ['-p', '请处理标准输入中的请求。'], stdin: withImagePaths(request) }),
  },
  opencode: {
    title: 'OpenCode',
    subcommand: 'run',
    flags: ['--auto'],
    prepare: (request) => ({ args: [], stdin: withImagePaths(request) }),
  },
  kimi: {
    title: 'Kimi Code',
    flags: ['--yolo'],
    prepare(request) {
      const file = request.output + '.prompt'
      writeFileSync(file, withImagePaths(request), { mode: 0o600 })
      return { args: ['-p', '请读取此文件，按其中的当前问题处理并回答：' + file], stdin: '' }
    },
  },
}

function agentFlags(name: string, model?: string) {
  return [...agents[name].flags, ...(model ? ['--model', model] : [])]
}

export function nativeCommand(name: string, executable: string, model?: string) {
  return [executable, ...agentFlags(name, model)]
}

export function prepareInvocation(
  name: string,
  executable: string,
  model: string | undefined,
  request: Request,
) {
  const { prepare, subcommand } = agents[name]
  const { args, stdin, result } = prepare(request)
  const flags = agentFlags(name, model)
  return {
    command: [executable, ...(subcommand ? [subcommand] : []), ...flags, ...args],
    stdin,
    result: result ?? ((stdout: string) => stdout),
  }
}

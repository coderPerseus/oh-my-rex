import { existsSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { home, configPath, read, type Config } from './storage'
import { agents } from './agents/registry'
import { findExecutables } from './agents/discovery'
export const modes = {
  direct: '汇总问答 · 并行执行',
  send: '原生 TUI · 填入并提交',
  draft: '原生 TUI · 仅填入',
}

export function validateConfig(config: Config) {
  if (
    !Array.isArray(config.agents) ||
    !config.agents.length ||
    new Set(config.agents).size !== config.agents.length ||
    config.agents.some((name) => typeof name !== 'string' || !Object.hasOwn(agents, name))
  )
    throw Error('请选择不重复的 Agent · ' + Object.keys(agents))
  if (typeof config.mode !== 'string' || !Object.hasOwn(modes, config.mode))
    throw Error('模式可选 direct / send / draft')
  for (const [kind, items] of Object.entries({ models: config.models, paths: config.paths })) {
    if (!items || typeof items !== 'object' || Array.isArray(items)) throw Error('无效配置 ' + kind)
    for (const [key, value] of Object.entries(items)) {
      if (
        !Object.hasOwn(agents, key) ||
        typeof value !== 'string' ||
        !value.trim() ||
        value.startsWith('-') ||
        /[\x00-\x1f\x7f]/.test(value) ||
        (kind === 'paths' && !isAbsolute(value))
      )
        throw Error('无效 ' + kind + ' · ' + key)
    }
  }
  return config
}

export function loadConfig() {
  const file = [
    configPath,
    join(home, '.config/rex-council-next/config.json'),
    join(home, '.config/rex-council/config.json'),
  ].find((path) => existsSync(path))
  const config = file ? read<Partial<Config>>(file) : {}
  const available = Object.keys(agents).filter(
    (name) => findExecutables(name, config.paths?.[name]).length,
  )
  const preferred = available.filter((name) => ['pi', 'claude', 'codex'].includes(name))
  const defaults = preferred.length ? preferred : available.slice(0, 3)
  return validateConfig({
    agents: config.agents ?? (defaults.length ? defaults : ['codex']),
    mode: config.mode ?? 'direct',
    models: config.models ?? {},
    paths: config.paths ?? {},
  })
}

import { object, rows, str, type Frame, type Rpc } from '../rpc.js'
import { nativeProviders, type ModelChoice, type NativeDriver } from '../../shared/ui.js'

// DSH 原生 ID 是序列化的账号和模型组合。仅在短名唯一时解析，提交仍使用完整 ID。
function nativeModelMatches(driver: NativeDriver, choices: readonly ModelChoice[], id: string) {
  if (driver === 'dsh' && id.startsWith('[')) {
    try {
      const pair: unknown = JSON.parse(id)
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(value => typeof value === 'string')) return []
      id = JSON.stringify(pair)
    } catch { return [] }
  }
  const exact = choices.find(model => model.id === id)
  if (exact || driver !== 'dsh' || !id) return exact ? [exact] : []
  const matches = choices.filter(model => {
    if (!model.id.startsWith('[')) return false
    try {
      const parts: unknown = JSON.parse(model.id)
      return Array.isArray(parts) && parts.length === 2 && typeof parts[0] === 'string' && parts[1] === id
    } catch { return false }
  })
  return matches
}

export function nativeModelError(driver: NativeDriver, choices: readonly ModelChoice[], id: string) {
  if (!id || !choices.length) return null
  const matches = nativeModelMatches(driver, choices, id)
  if (matches.length > 1) return { code: 'ambiguous_model', error: '多个账号有同名模型，请从 list_models=true 的结果中选择完整模型 ID' }
  return matches.length ? null : { code: 'model_not_found', error: '当前目录找不到该模型，请核对完整模型 ID' }
}

export function resolveNativeModel(driver: NativeDriver, choices: readonly ModelChoice[], id: string) {
  const matches = nativeModelMatches(driver, choices, id)
  return matches.length === 1 ? matches[0] : undefined
}

export function resolveInitialNativeModel(driver: NativeDriver, choices: readonly ModelChoice[],
  modelId?: string, effort?: string) {
  let next = modelId ? resolveNativeModel(driver, choices, modelId) : choices.length === 1 ? choices[0] : undefined
  const explicit = effort === 'default' ? undefined : effort
  if (effort === 'default' && nativeProviders[driver].effort === 'config') return null
  let saved = explicit
  if (next?.family && explicit) {
    const family = next.family
    next = choices.find(model => model.family === family && model.variant === explicit)
    saved = undefined
  }
  if (!next || (saved && !next.efforts?.includes(saved))) return null
  return { model: next.id, label: next.label, effort: saved, displayEffort: next.variant || saved }
}

type CatalogTransport = Pick<Rpc, 'call'>

export class PartialSelection extends Error {
  readonly actual: string
  constructor(actual: string) {
    super('模型已切换，推理档位不可用')
    this.actual = actual
  }
}
function choices(field?: Frame) {
  return rows(field?.options).flatMap(group => Array.isArray(group.options)
    ? rows(group.options).map(item => ({ ...item, groupName: str(group.name) } as Frame))
    : [group])
}

export class SessionModels {
  audio = false
  image = false
  get selected() {
    return this.options.find((m) => m.id === this.current)
  }
  options: ModelChoice[] = []
  current = ''
  get effort() {
    return str(this.config.find(o => o.id === 'reasoning_effort')?.currentValue) || undefined
  }
  private configOnly = false
  private readOptions() {
    const field = this.config.find(o => o.id === 'model')
    this.current = str(field?.currentValue)
    const efforts = choices(this.config.find(o => o.id === 'reasoning_effort')).map(o => str(o.value)).filter(Boolean)
    this.options = choices(field).filter(o => str(o.value)).map(o => ({
      ...(str(o.groupName) && { group: str(o.groupName), name: str(o.name) || str(o.value) }),
      id: str(o.value), label: [str(o.groupName), str(o.name) || str(o.value)].filter(Boolean).join(' · '),
      image: this.image, audio: this.audio, efforts: o.value === this.current ? efforts : undefined,
    }))
  }
  private config: Frame[] = []
  loadCodex(data: Frame, page: Frame) {
    this.current = str(data.model)
    this.options = rows(page.data)
      .filter((m) => !m.hidden && str(m.model))
      .map((m) => ({
        id: str(m.model),
        image: Array.isArray(m.inputModalities) && m.inputModalities.includes('image'),
        efforts: rows(m.supportedReasoningEfforts)
          .map((e) => str(e.reasoningEffort))
          .filter(Boolean),
        label: str(m.displayName) || str(m.model),
      }))
    this.current ||= str(rows(page.data).find((m) => m.isDefault)?.model)
  }
  async load(rpc: CatalogTransport, acp: boolean, data: Frame) {
    if (!acp) return this.loadCodex(data, await rpc.call('model/list', { includeHidden: false }))
    this.config = rows(data.configOptions)
    const models = object(data.models)
    this.configOnly = !Array.isArray(models.availableModels)
    if (this.configOnly) return this.readOptions()
    this.current = str(models.currentModelId)
    const sources = new Map(choices(this.config.find(o => o.id === 'model')).map(o => [str(o.value), str(o.groupName)]))
    const supported = this.names()
    this.options = rows(models.availableModels)
      .filter((m) => supported.some((name) => m.modelId === name || str(m.modelId).startsWith(name + '-')))
      .map((m) => {
        const id = str(m.modelId)
        const family = supported.find((n) => id === n || id.startsWith(n + '-'))!
        return {
          id,
          family,
          group: sources.get(family) || undefined,
          variant: id.slice(family.length + 1),
          image: this.image,
          audio: this.audio,
          label: str(m.name) || id,
        }
      })
  }
  private names() {
    return choices(this.config.find((o) => o.id === 'model'))
      .map((o) => str(o.value))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)
  }
  private async set(rpc: CatalogTransport, sessionId: string, configId: string, value: string) {
    const field = this.config.find(o => o.id === configId)
    if (!choices(field).some(o => o.value === value)) throw new Error()
    const result = await rpc.call('session/set_config_option', { sessionId, configId, value })
    this.config = rows(result.configOptions)
    if (!this.config.some(o => o.id === configId && o.currentValue === value)) throw new Error()
    if (this.configOnly) this.readOptions()
  }
  async selectEffort(rpc: CatalogTransport, sessionId: string, effort: string) {
    if (effort !== this.effort) await this.set(rpc, sessionId, 'reasoning_effort', effort)
  }
  async select(rpc: CatalogTransport, acp: boolean, sessionId: string, id: string) {
    if (!this.options.some((m) => m.id === id)) throw new Error()
    if (acp) {
      const name = this.names().find((n) => id === n || id.startsWith(n + '-'))
      if (!name) throw new Error()
      await this.set(rpc, sessionId, 'model', name)
      if (id !== name) {
        const level = id.slice(name.length + 1)
        if (
          !rows(this.config.find((o) => o.id === 'thought_level')?.options).some((o) => o.value === level)
        ) {
          const actual = str(this.config.find((o) => o.id === 'thought_level')?.currentValue)
          this.current = actual ? name + '-' + actual : name
          throw new PartialSelection(this.current)
        }
        await this.set(rpc, sessionId, 'thought_level', level)
      }
    }
    this.current = id
  }
}

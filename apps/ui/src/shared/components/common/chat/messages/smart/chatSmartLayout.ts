import { autoSpan, columnContext, horizontalTimeline, layoutGroup, type Group } from './layout/semantics'
import { accessibleLabel, renderSmartInline, smartUrlTarget, type RichText } from './smartText'
import { iconSlot, smartHeading, smartNotice } from './smartPresentation'
import { iconExamples } from './smartIcons'
import { svgSlot } from '@/utils/chart/chatSvg'
import { parseSmartSvg } from './smartSvg'
import { renderFigure } from './smartFigures'
import { isPresentationField, presentationAttributes, checkCount, componentId, isSmartNumber, SmartIssue, type Hint } from './smartValidation'
import { chartColors, colorAttribute, smartColorNames } from './smartColors'
import { parseObjectBlock } from './objectBlock'
import { escapeHtml } from '@/utils/escapeHtml'
import { refreshSmartRanking } from './chatSmartInteractive'
import { springStep } from '@/utils/scrubberMotion'
import type { SmartNode, SmartTree } from './smartTree'

type Fields = Record<string, unknown>
type Translate = (key: string, values?: Record<string, unknown>) => string
const objectKinds = new Set(['project', 'event', 'canvas', 'note', 'scheduled-task'])
function swatch(color: string) {
  return `<span class="chat-smart-swatch" aria-hidden="true"${colorAttribute(color)}></span>`
}

function fields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
  return value as Fields
}

function text(value: unknown, limit = 160) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error()
  return escapeHtml(value.trim())
}

function number(value: unknown) {
  if (!isSmartNumber(value)) throw new Error()
  return value
}

function id(value: unknown) {
  if (typeof value !== 'string' || !componentId.test(value)) throw new Error()
  return value
}

function bindingAttributes(value: unknown) {
  if (typeof value === 'string' && componentId.test(value)) return ` data-smart-bind="${value}"`
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  const { type, source, numerator, denominator } = value as Fields
  if ((type === 'count' || type === 'sum') && typeof source === 'string' && componentId.test(source)) {
    return ` data-smart-aggregate="${source}" data-smart-operation="${type}"`
  }
  if (type !== 'ratio' || typeof numerator !== 'string' || !componentId.test(numerator) ||
    typeof denominator !== 'string' || !componentId.test(denominator)) return ''
  return ` data-smart-numerator="${numerator}" data-smart-denominator="${denominator}"`
}

function actionTarget(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const action = value as Fields
  if (action.type === 'open-url') return smartUrlTarget(action.url)
  if (action.type === 'open-object' && (action.kind === 'file' || action.kind === 'folder')) {
    if (typeof action.id !== 'string' || action.id.length > 2048 || !/^\/(?:personal|project|workspace)\//u.test(action.id)) return null
    if (/[\\?#\u0000-\u001f\u007f]/u.test(action.id) || action.id.split('/').includes('..')) return null
    const href = `#local-file/${encodeURIComponent(`file://${action.id}`)}`
    return { tag: 'a' as const, attrs: ` href="${escapeHtml(href)}"` }
  }
  if (action.type !== 'open-object' || typeof action.kind !== 'string' || !objectKinds.has(action.kind) ||
    typeof action.id !== 'number' || !Number.isSafeInteger(action.id) || action.id <= 0) return null
  return { tag: 'button' as const, attrs: ` type="button" data-smart-kind="${action.kind}" data-smart-id="${action.id}"` }
}

export function renderSmartLayout({ layout, state: initialState, lines, warnings, plainText }: SmartTree, t: Translate, partial = false): string {
  let count = 0
  let objects = 0
  const state = new Map(Object.entries(initialState))
  function condition(value: unknown) {
    if (value == null) return ''
    const { state: name, equals } = fields(value)
    if (typeof name !== 'string') throw new SmartIssue('whenHint')
    const key = name
    if (!state.has(key) || typeof state.get(key) !== typeof equals
      || (typeof equals === 'string' && equals.length > 80)) throw new SmartIssue('whenHint')
    return ` data-smart-when="${key}" data-smart-equals="${escapeHtml(JSON.stringify(equals))}"${state.get(key) !== equals ? ' hidden' : ''}`
  }
  const controlIds = new Set<string>()
  const sliders = new Set<string>()
  const numericInputs = new Set<string>()
  const textInputs = new Set<string>()
  const checklists = new Set<string>()
  const lists = new Map<string, string | null>()
  const dependentBlocks: Array<{ component: SmartNode; html: string; ready: () => boolean }> = []
  function bindingHint(value: unknown): Hint {
    if (value && typeof value === 'object') {
      const { type } = value as Fields
      if (type === 'count') return 'bindingHint'
      if (type === 'sum') return 'sumHint'
    }
    return 'sourceHint'
  }
  function failure(entry: SmartNode, error?: unknown) {
    const issue = error instanceof SmartIssue ? error : entry.type === 'invalid' ? entry.issue : undefined
    const line = issue?.line ?? lines.get(entry)
    const reason = issue?.hint ?? 'syntaxHint'
    const message = line ? t('invalidLine', { line }) : t('invalidRegion')
    return smartNotice('error', reason, t('contentLost'), message + ' ' + t(reason, issue?.params))
  }
  function registerControl(component: SmartNode) {
    const key = component.id
    if (typeof key !== 'string' || !componentId.test(key) || controlIds.has(key)) {
      throw new SmartIssue('idHint')
    }
    controlIds.add(key)
    return key
  }
  function renderGroup(children: SmartNode[] | undefined, depth: number, group: Group = {}) {
    if (partial && children == null) return ''
    if (!Array.isArray(children)) throw new SmartIssue('childrenHint')
    const items = children
    if (!items.length || items.length > 24) throw new SmartIssue('limitHint')
    const parts: string[] = []
    for (const child of items) {
      const tracked = [controlIds, sliders, numericInputs, textInputs, checklists]
      const previous = tracked.map(set => new Set(set))
      const previousObjects = objects
      const previousDependencies = dependentBlocks.length
      let issue: unknown
      try {
        const column = !partial && !warnings.get(child)?.length && columnContext(group, child, items.length)
        const component = render(child, depth + 1, group.columns, column)
        if (component) {
          parts.push(component)
          continue
        }
      } catch (error) { issue = error }
      tracked.forEach((set, index) => {
        for (const key of set) if (!previous[index]!.has(key)) set.delete(key)
      })
      for (const key of lists.keys()) if (!controlIds.has(key)) lists.delete(key)
      objects = previousObjects
      dependentBlocks.length = previousDependencies
      if (!partial) parts.push(failure(child, issue))
    }
    return layoutGroup(items, parts, group, partial)
  }

  function render(component: SmartNode, depth: number, columns = 1, column = false): string {
    if (depth > 6 || ++count > 80) throw new SmartIssue('limitHint')
    const attrs = presentationAttributes(component)
    const spanAttr = (columns === 2 && component.span === 2) || autoSpan(component) ? ' data-ui-span="2"' : ''
    const notices = [...(warnings.get(component) ?? [])]
    const longFields = new Map<string, Set<number>>()
    const rich: RichText = (value, field, limit, owner = component, interactive = false) => {
      if (typeof value !== 'string') throw new SmartIssue('typeHint', lines.get(owner), {field})
      const raw = value.trim()
      if (!raw) return ''
      // 未知容器恢复时只展示原文。操作行内不能再嵌套链接和展开按钮。
      if (plainText.has(component)) return escapeHtml(raw)
      const {html: body, length} = renderSmartInline(raw, !interactive)
      if (length <= limit) return body.includes('<') ? `<span class="smart-rich">${body}</span>` : body
      const message = t('longField', {field, length, limit})
      if (!longFields.has(message)) longFields.set(message, new Set())
      longFields.get(message)!.add(lines.get(owner) ?? lines.get(component) ?? 1)
      if (interactive) return `<span class="smart-rich">${body}</span>`
      return `<span class="smart-long"><span class="smart-rich">${body}</span><button type="button" data-smart-expand aria-expanded="false"><span>${t('expandText')}</span><span>${t('foldText')}</span></button></span>`
    }
    let html = renderComponent(component, depth, rich, column)
    if (longFields.size) notices.push({kind:'length', line:lines.get(component) ?? 1})
    if (attrs) html = html.replace(/^<([a-z0-9]+)/, `<$1${attrs}`)
    if (html && !partial && notices?.length) {
      const diagnostics = Array.from(longFields, ([message, rows]) => t('longLines', {lines:[...rows].join(', '), message}))
      const recovery = notices.find(issue => issue.kind === 'recovery')
      if (recovery) {
        diagnostics.push(t('recoveryHint', { line: recovery.line }))
        if (recovery.omitted.length) diagnostics.push(t('omittedHint', { lines: recovery.omitted.join(', ') }))
      }
      const ignored = new Map<string, Set<number>>()
      for (const issue of notices) {
        if (issue.kind !== 'layout') continue
        if (!ignored.has(issue.field)) ignored.set(issue.field, new Set())
        ignored.get(issue.field)!.add(issue.line)
      }
      for (const [fields, rows] of ignored) diagnostics.push(t('layoutWarning', {line:[...rows].join(', '), fields}))
      for (const kind of ['color', 'icon', 'row', 'syntax', 'link'] as const) {
        const issues = notices.filter(issue => issue.kind === kind)
        if (!issues.length) continue
        const messages: string[] = []
        const rows: number[] = []
        for (const issue of issues) {
          if (issue.kind === 'row' && issue.hint) {
            messages.push(t('rowSkipped', { line: issue.line }) + ' ' + t(issue.hint, issue.params))
          } else rows.push(issue.line)
        }
        if (rows.length) messages.push(t(kind + 'Warning', { lines: rows.join(', '), colors: smartColorNames, icons: iconExamples }))
        diagnostics.push(...messages)
      }
      const kinds = [...new Set(notices.map(issue => issue.kind))]
      const lost = kinds.includes('row') || recovery?.omitted.length
      const adjustment = kinds.includes('link') ? 'linkDisabled' : kinds.includes('syntax') ? 'syntaxAdjusted' : 'styleAdjusted'
      const summary = t(lost ? 'contentLost' : recovery ? 'layoutRecovered' : adjustment)
      html = `<div class="smart-with-notices">${smartNotice('warning', kinds, summary, diagnostics.join(' '), Boolean(lost))}${html}</div>`
    }
    let result = html && component.when != null ? `<div${condition(component.when)}>${html}</div>` : html
    if (!result) return result
    if (spanAttr) result = result.replace(/^<([a-z0-9]+)/, `<$1${spanAttr}`)
    const filter = component.filter == null ? null : fields(component.filter)
    const bind = component.bind
    const numeric = (key: unknown) => typeof key === 'string' && (sliders.has(key) || numericInputs.has(key))
    function bindingReady() {
      if (!bindingAttributes(bind)) return false
      if (typeof bind === 'string') return numeric(bind) || (component.type === 'metric' && textInputs.has(bind))
      if (!bind || typeof bind !== 'object' || Array.isArray(bind)) return false
      const value = fields(bind)
      if (value.type === 'ratio') return numeric(value.numerator) && numeric(value.denominator)
      const key = String(value.source)
      if (value.type === 'sum') return checklists.has(key)
      const source = lists.get(key)
      return value.type === 'count' && (checklists.has(key) || source === null || (source !== undefined && sliders.has(source)))
    }
    const ready = (component.type === 'metric' || component.type === 'progress') && bind != null ? bindingReady
      : component.type === 'list' && filter ? () => sliders.has(String(filter.slider))
      : component.type === 'chart' && filter ? () => sliders.has(String(filter.source)) || numericInputs.has(String(filter.source))
      : component.type === 'ranking' ? () => component.criteria?.every(item => sliders.has(String(item.weight))) === true
      : null
    if (!ready) return result
    return `<!--smart-dependency-${dependentBlocks.push({ component, html: result, ready }) - 1}-->`
  }

  function renderComponent(component: SmartNode, depth: number, rich: RichText, column = false): string {
    switch (component.type) {
      case 'svg': {
        if (!parseSmartSvg(component.drawing)) throw new SmartIssue('svgHint')
        return `<div class="smart-vector" data-smart-alt="${text(component.alt)}">${svgSlot(component.drawing)}</div>`
      }
      case 'table':
      case 'ring': return renderFigure(component, rich)
      case 'badge':
      case 'avatar': {
        const label = component.type === 'badge' ? rich(component.label, 'label', 80, component, true) : text(component.label,80)
        const initial = escapeHtml(Array.from(String(component.label).trim())[0]!)
        const prefix = component.type === 'avatar' ? `<span aria-hidden="true">${initial}</span>` : ''
        return `<span class="smart-${component.type}"${colorAttribute(component.color)}>${prefix}${label}</span>`
      }
      case 'divider': return '<div class="smart-divider" role="separator"></div>'
      case 'icon': {
        const icon = iconSlot(component.name)
        if (!icon) throw new SmartIssue('iconHint', undefined, { icons: iconExamples })
        return `<span class="smart-glyph"${colorAttribute(component.color)}>${icon}</span>`
      }
      case 'collapse': {
        const body = renderGroup(component.children, depth)
        return `<details class="smart-collapse">${smartHeading(component, rich, 'summary', t('detailsLabel'))}${body}</details>`
      }
      case 'row':
        return `<div class="smart-inline">${renderGroup(component.children, depth, {kind:'row'})}</div>`
      case 'callout': {
        const icon = iconSlot(component.icon)
        return `<div class="smart-callout"${colorAttribute(component.color)}>${icon}${renderGroup(component.children, depth)}</div>`
      }
      case 'hero':
        return `<section class="smart-hero">${renderGroup(component.children, depth)}</section>`
      case 'image':
      case 'object':
      case 'object-list': {
        const image = component.type === 'image'
        const payload = image ? {type:'object',kind:'file',path:component.src}
          : Object.fromEntries(Object.entries(component).filter(([key])=>!isPresentationField(key)))
        if (image && !/\.(png|jpe?g|gif|webp|avif|svg)$/i.test(String(component.src))) throw new SmartIssue('referenceHint')
        let block
        try { block = parseObjectBlock(payload) } catch { throw new SmartIssue('referenceHint') }
        objects += block.refs.length
        if (objects > 30) throw new SmartIssue('limitHint')
        if (image) return `<div class="smart-cover" data-smart-alt="${text(component.alt)}" data-smart-objects="${escapeHtml(JSON.stringify(payload))}"></div>`
        const layout = component.kind === 'file' || component.kind === 'folder' ? 'files' : block.density
        return `<div class="chat-smart-objects is-${layout}" data-smart-objects="${escapeHtml(JSON.stringify(payload))}"></div>`
      }
      case 'panel': {
        const height = component.height ?? 'auto'
        if (height !== 'auto' && height !== 'compact' && height !== 'regular' && height !== 'tall') throw new Error()
        const label = component.label == null || component.label === '' ? '' : accessibleLabel(component.label)
        const labelAttrs = label ? ` aria-label="${label}"` : ''
        const title = smartHeading(component, rich)
        const header = component.header == null ? '' : renderGroup(component.header, depth)
        const body = renderGroup(component.children, depth)
        const footer = component.footer == null ? '' : renderGroup(component.footer, depth)
        const scrollAttrs = height === 'auto' ? '' : ` tabindex="0"${label ? ` role="region"${labelAttrs}` : ''}`
        return `<section class="chat-smart-panel"${colorAttribute(component.color)} data-smart-height="${height}"${labelAttrs}>
          ${title || header ? `<header>${title}${header}</header>` : ''}
          <div class="chat-smart-panel-body"${scrollAttrs}>${body}</div>
          ${footer ? `<footer>${footer}</footer>` : ''}
        </section>`
      }
      case 'toolbar': {
        const orientation = component.orientation ?? 'horizontal'
        if (orientation !== 'horizontal' && orientation !== 'vertical') throw new Error()
        const children = renderGroup(component.children, depth, {kind:'inline'})
        const groupAttrs = component.label == null ? '' : ` role="group" aria-label="${text(component.label)}"`
        return children ? `<div class="chat-smart-toolbar" data-smart-orientation="${orientation}"${groupAttrs}>${children}</div>` : ''
      }
      case 'timeline': {
        checkCount(component.items, 'item', 1, 30)
        const items = component.items.map(item => {
          const status = item.status
          const state = status === 'done' || status === 'current' || status === 'planned' ? status : ''
          const target = actionTarget(item.action)
          const title = `${iconSlot(item.icon)}${rich(item.label, 'label', 160, item, !!item.action)}`
          const detail = item.detail == null ? '' : `<span class="chat-smart-list-detail">${rich(item.detail, 'detail', 320, item, !!item.action)}</span>`
          return `<li data-smart-time-state="${state}"><span class="chat-smart-list-detail">${text(item.when, 80)}${state ? ` · ${t(`timeline_${state}`)}` : ''}</span>
            <strong class="chat-smart-label">${target ? `<${target.tag}${target.attrs}>${title}</${target.tag}>` : title}</strong>${detail}</li>`
        }).join('')
        const heading = component.label == null ? '' : `<h4>${rich(component.label, 'label', 160)}</h4>`
        return `<section class="chat-smart-section chat-smart-timeline" data-smart-orientation="${horizontalTimeline(component) ? 'horizontal' : 'vertical'}">${heading}<ol>${items}</ol></section>`
      }
      case 'ranking': {
        checkCount(component.criteria, 'criterion', 2, 8)
        checkCount(component.items, 'item', 1, 12)
        const criteria = component.criteria
        const keys = criteria.map(criterion => id(criterion.id))
        const weights = criteria.map(criterion => id(criterion.weight))
        if (new Set(keys).size !== keys.length || new Set(weights).size !== weights.length) throw new SmartIssue('idHint')
        const labels = criteria.map(criterion => text(criterion.label, 80))
        const items = component.items.map((item, index) => {
          const scores = fields(item.scores)
          const values = keys.map(key => {
            const score = scores[key]
            if (!isSmartNumber(score) || score < 0 || score > 10) throw new SmartIssue('typeHint', lines.get(item), { field: 'scores' })
            return score
          })
          const title = text(item.label)
          const breakdown = values.map((score, position) => `${labels[position]} ${score}`).join(' · ')
          return `<li data-smart-scores="${values.join(' ')}" data-smart-order="${index}">
            <div class="chat-smart-ranking-label"><strong>${title}</strong><span data-smart-score>—</span></div>
            <progress value="0" max="10" aria-label="${title}"></progress><span class="chat-smart-list-detail">${breakdown}</span></li>`
        }).join('')
        const heading = component.label == null ? '' : `<h4>${rich(component.label, 'label', 160)}</h4>`
        return `<section class="chat-smart-section chat-smart-ranking" data-smart-ranking="${weights.join(' ')}">${heading}<ol>${items}</ol>
          <button class="chat-smart-local-button" type="button" data-smart-reset-weights>${t('resetWeights')}</button></section>`
      }
      case 'wizard': {
        checkCount(component.steps, 'step', 2, 6)
        const steps = component.steps
        const keys = steps.map(step => id(step.id))
        if (new Set(keys).size !== keys.length) throw new SmartIssue('idHint')
        const title = component.label == null ? '' : text(component.label)
        const heading = title ? `<h4>${title}</h4>` : ''
        const progressLabel = title ? ` aria-label="${title}"` : ''
        const panels = steps.map((step, index) => {
          if (step.required != null && !Array.isArray(step.required)) throw new Error()
          const required = Array.isArray(step.required) ? step.required.map(id) : []
          const before = new Set(controlIds)
          const content = renderGroup(step.children, depth)
          if (required.some(key => before.has(key) || !controlIds.has(key))) throw new SmartIssue('typeHint', lines.get(step), { field: 'required' })
          const previous = index ? `<button class="chat-smart-local-button" type="button" data-smart-step="previous">${t('previousStep')}</button>` : ''
          const next = index + 1 < steps.length ? `<button class="chat-smart-local-button" type="button" data-smart-step="next">${t('nextStep')}</button>` : ''
          return `<div class="chat-smart-wizard-panel" data-smart-step-panel="${keys[index]}" data-smart-required="${required.join(' ')}"${index ? ' hidden' : ''}>
            <div class="chat-smart-wizard-heading"><h4 tabindex="-1">${text(step.label)}</h4><span class="chat-smart-list-detail">${t('stepPosition', { current: index + 1, total: steps.length })}</span></div>
            ${content}<div class="chat-smart-wizard-actions">${previous}${next}</div></div>`
        }).join('')
        return `<section class="chat-smart-section chat-smart-wizard">${heading}
          <progress value="1" max="${steps.length}"${progressLabel}></progress>${panels}<p role="alert" hidden>${t('requiredStep')}</p></section>`
      }
      case 'switch': {
        checkCount(component.options, 'option', 2, 6)
        const options = component.options
        const keys = options.map(option => id(option.id))
        const stateKey = component.state == null ? null : id(component.state)
        if (stateKey && !state.has(stateKey)) throw new SmartIssue('stateHint')
        const active = stateKey ? state.get(stateKey) : component.default == null ? keys[0] : id(component.default)
        if (new Set(keys).size !== keys.length) throw new SmartIssue('idHint')
        if (typeof active !== 'string' || !keys.includes(active)) throw new SmartIssue('stateHint')
        const buttons = options.map((option, index) =>
          `<button type="button" data-smart-choice="${keys[index]}" aria-pressed="${keys[index] === active}">${rich(option.label, 'label', 80, option, true)}</button>`).join('')
        const panels = options.map((option, index) =>
          `<div data-smart-panel="${keys[index]}"${keys[index] === active ? '' : ' hidden'}>${renderGroup(option.children, depth)}</div>`).join('')
        return `<div class="chat-smart-switch"${stateKey ? ` data-smart-state-key="${stateKey}"` : ''}><div class="chat-smart-switch-options" role="group" aria-label="${text(component.label)}">${buttons}</div>${panels}</div>`
      }
      case 'stack':
      case 'section':
      case 'grid': {
        if (component.type === 'grid' && !partial && !component.children?.length) throw new SmartIssue('gridHint')
        const columns = component.type === 'grid' && component.columns === 2 ? 2 : 1
        return renderGroup(component.children, depth, {
          kind: component.type, columns, column,
          ordered: plainText.has(component) || component.when != null || Object.keys(component).some(isPresentationField),
          heading: component.type === 'section' ? smartHeading(component, rich) : '',
        })
      }
      case 'title':
      case 'hint':
      case 'text':
      case 'highlight':
      case 'quote': {
        const kind = component.type
        const body = rich(component.text, 'text', 1000)
        const color = colorAttribute(component.color)
        if (kind === 'quote') {
          const cite = component.source ? `<cite>${rich(component.source, 'source', 160)}</cite>` : ''
          return `<blockquote class="chat-smart-text is-quote"${color}>${iconSlot(component.icon ?? 'ri-double-quotes-l')}<span>${body}${cite}</span></blockquote>`
        }
        const content = kind === 'highlight' ? `<mark>${body}</mark>` : body
        return `<div class="chat-smart-text is-${kind === 'text' ? 'body' : kind}"${color}>${iconSlot(component.icon)}<span>${content}</span></div>`
      }
      case 'metric': {
        const binding = bindingAttributes(component.bind)
        const initial = component.value ?? (binding ? 0 : undefined)
        const value = typeof initial === 'number' ? number(initial) : initial === '' ? '—' : text(initial, 80)
        return `<div class="chat-smart-metric"${colorAttribute(component.color)}${binding}><span class="chat-smart-label">${iconSlot(component.icon)}${rich(component.label, 'label', 160, component, true)}</span><strong><span>${value}</span><span data-smart-unit>${component.unit == null || component.unit === '' ? '' : text(component.unit, 20)}</span></strong></div>`
      }
      case 'progress': {
        const binding = bindingAttributes(component.bind)
        const current = number(component.value ?? (binding ? 0 : undefined)), max = number(component.max ?? 100)
        const caption = accessibleLabel(component.label)
        return `<div class="chat-smart-progress-block"${colorAttribute(component.color)}${binding}><span class="chat-smart-label">${iconSlot(component.icon)}${rich(component.label, 'label', 160, component, true)}</span>
          <strong><span>${current}</span><span data-smart-unit>${component.unit == null || component.unit === '' ? ` / ${max}` : text(component.unit, 20)}</span></strong>
          <progress value="${current}" max="${max}" aria-label="${caption}"></progress></div>`
      }
      case 'slider': {
        const key = registerControl(component)
        const min = number(component.min), max = number(component.max), step = number(component.step ?? 1), current = number(component.value)
        sliders.add(key)
        const label = accessibleLabel(component.label)
        return `<label class="chat-smart-slider"${colorAttribute(component.color)}><span class="chat-smart-label">${iconSlot(component.icon)}${rich(component.label, 'label', 160, component, true)}</span><strong data-smart-value>${current}</strong>
          <span class="chat-smart-slider-control">
            <span class="chat-smart-slider-track" aria-hidden="true">
              <span class="chat-smart-slider-fill"></span>
              <span class="chat-smart-slider-thumb"></span>
            </span>
            <input type="range" class="progress-range" data-smart-slider="${key}" min="${min}" max="${max}" step="${step}" value="${current}" aria-label="${label}">
          </span>
        </label>`
      }
      case 'input': {
        const { inputType, value } = component
        if (inputType !== 'number' && inputType !== 'text') return ''
        const key = registerControl(component)
        if (inputType === 'number') numericInputs.add(key)
        else textInputs.add(key)
        const label = accessibleLabel(component.label)
        const initial = value == null ? '' : inputType === 'number'
          ? number(value) : value === '' ? '' : text(value, 240)
        const constraints = inputType === 'text' ? 'maxlength="240"' : 'step="any"'
        return `<div class="chat-smart-input"><span class="chat-smart-label">${rich(component.label, 'label', 160, component, true)}</span><input class="form-input" type="${inputType}" data-smart-input="${key}" value="${initial}" aria-label="${label}" autocomplete="off" ${constraints}></div>`
      }
      case 'checklist': {
        checkCount(component.items, 'item', 1, 30)
        const key = registerControl(component)
        checklists.add(key)
        const items = component.items.map(item => {
          const amount = number(item.value ?? 0)
          const detail = item.detail == null ? '' : `<span class="chat-smart-list-detail">${rich(item.detail, 'detail', 320, item, true)}</span>`
          return `<label class="chat-smart-checklist-item"><input type="checkbox" data-smart-checklist="${key}" value="${amount}"${item.checked === true ? ' checked' : ''}>
            <span><strong>${rich(item.label, 'label', 160, item, true)}</strong>${detail}</span></label>`
        })
        const legend = component.label == null ? '' : `<legend>${rich(component.label, 'label', 160, component, true)}</legend>`
        return `<fieldset class="chat-smart-checklist">${legend}<div class="chat-smart-checklist-items">${items.join('')}</div></fieldset>`
      }
      case 'button': {
        const action = component.action as Fields | null | undefined
        function buttonMarkup(tag: 'a' | 'button', attributes: string) {
          const label = accessibleLabel(component.label)
          const icon = iconSlot(component.icon)
          const variant = component.variant === 'tile' ? 'tile' : component.variant === 'icon' && icon ? 'icon' : ''
          const attrs = variant ? ` data-smart-button-variant="${variant}"` : ''
          const name = variant === 'icon' ? ` aria-label="${label}" title="${label}"` : ''
          const body = icon + (variant === 'icon' ? '' : `<span>${rich(component.label, 'label', 160, component, true)}</span>`)
          return `<${tag} class="chat-smart-button"${attributes}${attrs}${name}>${body}</${tag}>`
        }
        if (action?.type === 'set-state' || action?.type === 'toggle-state') {
          const key = typeof action.state === 'string' ? action.state : ''
          const current = state.get(key)
          if (current === undefined) throw new SmartIssue('stateHint')
          if (action.type === 'toggle-state' && typeof current !== 'boolean') throw new SmartIssue('stateHint')
          if (action.type === 'set-state' && (typeof current !== typeof action.value
            || (typeof action.value === 'string' && action.value.length > 80))) throw new SmartIssue('stateHint')
          const value = action.type === 'set-state' ? ` data-smart-value="${escapeHtml(JSON.stringify(action.value))}"` : ''
          return buttonMarkup('button', ` type="button" data-smart-set="${key}"${value}`)
        }
        if (action?.type === 'bind-im' && typeof action.platform === 'string' && /^(qq|wechat|feishu)$/.test(action.platform))
          return buttonMarkup('button', ` type="button" data-smart-bind-im="${action.platform}"`)
        const target = actionTarget(component.action)
        if (!target) throw new SmartIssue('actionHint')
        return buttonMarkup(target.tag, target.attrs)
      }
      case 'chart': {
        const { kind, points, series } = component
        const labels: unknown[] = Array.isArray(component.labels) ? component.labels : []
        if (kind !== 'line' && kind !== 'bar' && kind !== 'pie') throw new Error()
        const multi = series !== undefined
        if (multi && (component.filter != null || points !== undefined || !series.length || series.length > 6))
          throw new SmartIssue('chartHint')
        if (!multi && (!points?.length || points.length > 40 || component.labels !== undefined)) throw new SmartIssue('chartHint')
        const unit = component.unit == null || component.unit === '' ? '' : text(component.unit, 20)
        const filter = component.filter == null ? null : fields(component.filter)
        const source = filter ? id(filter.source) : null
        const colored = multi ? series : kind === 'pie' ? points : []
        const palette = chartColors((colored ?? []).map(item => item.color))
        const datasets = multi ? series.map(dataset => {
          if (!Array.isArray(dataset.values)) throw new SmartIssue('seriesHint', lines.get(dataset))
          return { label: text(dataset.label, 80), values: dataset.values.map(value => value === null ? null : number(value)) }
        }) : []
        const rows = multi ? labels.map((label, index) =>
          `<li data-smart-point><span>${text(label, 80)}</span><div>${datasets.map(({ label, values }, seriesIndex) => {
            const value = values[index]
            return `<div>${swatch(palette[seriesIndex]!)}${label} <strong data-smart-series-label="${label}"${value == null ? '' : ` data-smart-value="${value}"`}>${value == null ? '—' : `${value}${unit}`}</strong></div>`
          }).join('')}</div></li>`,
        ).join('') : points!.map((item, index) => {
          const value = item.value === null ? null : number(item.value)
          return `<li data-smart-point${value === null ? '' : ` data-smart-compare="${value}"`}><span>${kind === 'pie' ? swatch(palette[index]!) : ''}${text(item.label, 80)}</span><strong>${value === null ? '—' : `${value}${unit}`}</strong></li>`
        }).join('')
        const compact = component.compact === true
        const heading = smartHeading(component, rich, compact ? 'h4' : 'figcaption')
        const totals = compact ? (multi
          ? datasets.map(({label}, i) => `<span>${swatch(palette[i]!)}${label} <strong data-smart-last></strong></span>`).join('')
          : '<strong data-smart-last></strong>') : ''
        return `<figure class="chat-smart-chart"${compact ? ' data-smart-compact' : ''} data-smart-chart="${kind}" data-smart-chart-unit="${unit}"${colorAttribute(component.color)}${source ? ` data-smart-filter="${source}" data-smart-operator="${filter?.operator}"` : ''}>
          ${compact ? `<div class="smart-chart-head">${heading}<div class="smart-chart-values">${totals}</div></div>` : heading}
          <div class="chat-smart-chart-canvas"><canvas aria-hidden="true"></canvas></div>
          ${compact ? '<div class="smart-chart-range"><span></span><span></span></div>' : ''}
          ${kind === 'pie' ? '<ul class="chat-smart-pie-legend" data-smart-pie-legend hidden></ul>' : ''}
          <details><summary><span data-smart-chevron aria-hidden="true"></span>${t('chartData')}</summary><ul>${rows}</ul></details>
          <p class="chat-smart-view-notice" data-smart-empty hidden>${t('empty')}</p>
        </figure>`
      }
      case 'list': {
        checkCount(component.items, 'item', 1, 30)
        const filter = component.filter == null ? null : fields(component.filter)
        const source = filter ? id(filter.slider) : null
        const listId = component.id == null ? null : registerControl(component)
        if (listId) lists.set(listId, source)
        const items = component.items.map(item => {
          const label = rich(item.label, 'label', 160, item, !!item.action)
          const detail = item.detail == null ? '' : `<span class="chat-smart-list-detail">${rich(item.detail, 'detail', 320, item, !!item.action)}</span>`
          const target = actionTarget(item.action)
          const tag = target?.tag ?? 'div'
          return `<li${source ? ` data-smart-compare="${number(item.value)}"` : ''}><${tag} class="chat-smart-row"${target?.attrs ?? ''}><strong class="chat-smart-label">${iconSlot(item.icon)}${label}</strong>${detail}</${tag}></li>`
        })
        const name = listId ? ` data-smart-list="${listId}"` : ''
        const title = smartHeading(component, rich)
        const density = component.density ? ` data-smart-density="${component.density}"` : ''
        return `<div class="chat-smart-list"${density}${name}${source ? ` data-smart-filter="${source}" data-smart-operator="${filter?.operator}"` : ''}>
          ${title}<ul class="chat-smart-rows">${items.join('')}</ul>
          <div class="chat-smart-view-notice" data-smart-empty${items.length ? ' hidden' : ''}>${t('empty')}</div>
        </div>`
      }
      case 'invalid': return ''
      default:
        component satisfies never
        throw new Error()
    }
  }
  let content = ''
  try { content = render(layout, 0) } catch (error) { return partial ? '' : failure(layout, error) }
  if (!content) return partial ? '' : failure(layout)
  let rootError = ''
  const html = content.replace(/<!--smart-dependency-(\d+)-->/gu, (_, index) => {
    const block = dependentBlocks[Number(index)]!
    if (block.ready()) return block.html
    const hint: Hint = block.component.bind != null ? bindingHint(block.component.bind) : 'filterHint'
    const criterion = block.component.type === 'ranking'
      ? block.component.criteria?.find(row => !sliders.has(String(row.weight))) : undefined
    const notice = failure(block.component, new SmartIssue(hint, criterion && lines.get(criterion)))
    if (block.component === layout) rootError = notice
    return partial ? '<div hidden></div>' : notice
  })
  if (rootError) return partial ? '' : rootError
  const initial = state.size ? ` data-smart-state="${escapeHtml(JSON.stringify(Object.fromEntries(state)))}"` : ''
  // 多根会自动组成 stack，首行控件也保留相同父节点，追加时不丢输入。
  const body = layout.type === 'stack' ? html : `<div class="chat-smart-layout" data-columns="1">${html}</div>`
  return `<section class="chat-smart-view chat-smart-layout-view"${initial}>${body}</section>`
}

function readRatio(view: Element, numerator?: string, denominator?: string) {
  if (!numerator || !denominator || !componentId.test(numerator) || !componentId.test(denominator)) return undefined
  function read(key: string) {
    return view.querySelector<HTMLInputElement>(`input[data-smart-slider="${key}"],input[type="number"][data-smart-input="${key}"]`)?.valueAsNumber
  }
  const top = read(numerator)
  const bottom = read(denominator)
  if (top === undefined || bottom === undefined) return undefined
  const percentage = top / bottom * 100
  return Number.isFinite(percentage) ? Number(percentage.toFixed(2)) : null
}

function updateBoundValue(target: HTMLElement, current: string | number | null, showActual = false) {
  const progress = target.querySelector<HTMLProgressElement>(':scope > progress')
  const numeric = typeof current === 'number' ? current : null
  if (progress) progress.value = Math.min(progress.max, Math.max(0, numeric ?? 0))
  const display = target.querySelector(':scope > strong > span:first-child')
  const shown = progress && !showActual ? numeric === null ? null : progress.value : current
  if (display) display.textContent = shown === null ? '—' : String(shown)
  const unit = target.querySelector<HTMLElement>(':scope > strong > [data-smart-unit]')
  if (unit) unit.hidden = shown === null || shown === ''
}

export function updateSmartViewControl(input: HTMLInputElement) {
  const view = input.closest('.chat-smart-layout-view')
  const { smartSlider, smartInput, smartChecklist } = input.dataset
  const key = smartSlider ?? smartInput ?? smartChecklist
  if (!view || !key || !componentId.test(key)) return
  if (smartSlider && input.type === 'range') {
    updateSmartViewSlider(input, view, key)
  } else if (smartInput && (input.type === 'number' || input.type === 'text')) {
    const value = input.type === 'text' ? input.value.slice(0, 240) : input.valueAsNumber
    for (const target of view.querySelectorAll<HTMLElement>(`[data-smart-bind="${key}"]`)) {
      updateBoundValue(target, typeof value === 'string' || Number.isFinite(value) ? value : null)
    }
    if (typeof value === 'number') {
      updateRatios(view, key)
      updateSmartViewFilters(view, key, value)
    }
  } else if (smartChecklist && input.type === 'checkbox') {
    const selected = [...view.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][data-smart-checklist="${key}"]:checked`)]
    const sum = Number(selected.reduce((total, option) => total + Number(option.value), 0).toFixed(8))
    for (const target of view.querySelectorAll<HTMLElement>(`[data-smart-aggregate="${key}"]`)) {
      updateBoundValue(target, target.dataset.smartOperation === 'sum' ? sum : selected.length)
    }
  }
}

interface SliderSpringState {
  position: number
  velocity: number
  target: number
  frame: number
}
const sliderSprings = new WeakMap<HTMLInputElement, SliderSpringState>()

function setSliderVisualPosition(input: HTMLInputElement, ratio: number) {
  const pct = `${Math.max(0, Math.min(1, ratio)) * 100}%`
  input.style.setProperty('--progress-position', pct)
  input.closest<HTMLElement>('.chat-smart-slider-control')?.style.setProperty('--progress-position', pct)
}

function animateSmartSlider(input: HTMLInputElement, targetRatio: number) {
  const target = Math.max(0, Math.min(1, targetRatio))
  const reduced = typeof window === 'undefined'
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    || !window.requestAnimationFrame
  if (reduced) {
    const existing = sliderSprings.get(input)
    if (existing?.frame) cancelAnimationFrame(existing.frame)
    sliderSprings.delete(input)
    setSliderVisualPosition(input, target)
    return
  }
  const control = input.closest<HTMLElement>('.chat-smart-slider-control')
  const rawPct = parseFloat(control?.style.getPropertyValue('--progress-position') || input.style.getPropertyValue('--progress-position'))
  let state = sliderSprings.get(input)
  if (!state) {
    state = { position: Number.isFinite(rawPct) ? rawPct / 100 : target, velocity: 0, target, frame: 0 }
    sliderSprings.set(input, state)
  }
  state.target = target
  if ((state.target - state.position) * state.velocity < 0) state.velocity = 0
  if (state.frame) return
  let previous = performance.now()
  const tick = (now: number) => {
    if (!input.isConnected) {
      state!.frame = 0
      sliderSprings.delete(input)
      return
    }
    const step = springStep(state!.position, state!.velocity, state!.target, now - previous)
    if (!step.moving) {
      state!.position = state!.target
      state!.velocity = 0
      state!.frame = 0
      setSliderVisualPosition(input, state!.target)
      return
    }
    previous = now
    state!.position = step.position
    state!.velocity = step.velocity
    setSliderVisualPosition(input, step.position)
    state!.frame = requestAnimationFrame(tick)
  }
  state.frame = requestAnimationFrame(tick)
}

function updateSmartViewSlider(input: HTMLInputElement, view: Element, key: string) {
  const value = input.valueAsNumber
  if (!Number.isFinite(value)) return
  const min = Number(input.min), max = Number(input.max)
  if (max > min) animateSmartSlider(input, (value - min) / (max - min))
  const output = input.closest('.chat-smart-slider')?.querySelector('[data-smart-value]')
  if (output) output.textContent = String(value)
  for (const target of view.querySelectorAll<HTMLElement>(`[data-smart-bind="${key}"]`)) updateBoundValue(target, value)
  updateRatios(view, key)
  updateSmartViewFilters(view, key, value)
  for (const ranking of view.querySelectorAll<HTMLElement>(`[data-smart-ranking~="${key}"]`)) refreshSmartRanking(ranking)
}

function updateRatios(view: Element, key: string) {
  for (const target of view.querySelectorAll<HTMLElement>(`[data-smart-numerator="${key}"], [data-smart-denominator="${key}"]`)) {
    const current = readRatio(view, target.dataset.smartNumerator, target.dataset.smartDenominator)
    if (current !== undefined) updateBoundValue(target, current, true)
  }
}

export function updateListCount(list: HTMLElement) {
  const key = list.dataset.smartList
  const view = list.closest('.chat-smart-layout-view')
  if (!view || !key || !componentId.test(key)) return
  const visible = list.querySelectorAll(':scope > ul > li:not([hidden])').length
  for (const target of view.querySelectorAll<HTMLElement>(`[data-smart-aggregate="${key}"][data-smart-operation="count"]`)) {
    updateBoundValue(target, visible)
  }
}

function updateSmartViewFilters(view: Element, key: string, value: number) {
  for (const list of view.querySelectorAll<HTMLElement>(`[data-smart-filter="${key}"]`)) {
    const chart = Boolean(list.dataset.smartChart)
    let visible = 0
    for (const row of list.querySelectorAll<HTMLElement>(chart ? ':scope > details > ul > li[data-smart-point]' : ':scope > ul > li[data-smart-compare]')) {
      if (row.dataset.smartCompare === undefined) continue
      const item = Number(row.dataset.smartCompare)
      row.hidden = Number.isFinite(value) && (list.dataset.smartOperator === 'gte' ? item < value : item > value)
      if (!row.hidden) visible++
    }
    const empty = list.querySelector<HTMLElement>(':scope > [data-smart-empty]')
    if (empty) empty.hidden = visible > 0
    if (chart) list.dispatchEvent(new Event('smart-chart-update'))
    else updateListCount(list)
  }
}

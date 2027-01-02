import { publicDefinition } from './parameter-summary.js'
import type { PreparedToolDefinition } from '../../models.js'
import { actions, domains, ignored, toolKeywords } from './search-keywords.js'

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
const concepts = new Map<string, string>()
const verbs = new Set<string>()
for (const group of [...actions, ...domains]) {
  const words = group.split(' ')
  const key = words[0]!
  if (actions.includes(group)) verbs.add(key)
  for (const word of words) concepts.set(word, key)
}
function normalize(s: string) {
  return s.normalize('NFKC').toLowerCase().trim()
}
// ICU 可能把「通讯录」「工作区」切成零散单字，先保护领域复合词。
const compounds = new RegExp([...concepts.keys()].filter(word => /^\p{Script=Han}{2,}$/u.test(word))
  .sort((a, b) => b.length - a.length).join('|'), 'gu')
function tokens(value: string) {
  const normalized = normalize(value).replaceAll('_', ' ')
    .replace(compounds, word => ' ' + concepts.get(word)! + ' ')
  const terms = new Set<string>()
  for (const { segment, isWordLike } of segmenter.segment(normalized)) {
    if (!isWordLike || ignored.has(segment)) continue
    const key = concepts.get(segment)
    terms.add(key ?? segment)
  }
  return terms
}

export function rankToolSearch(query: string, available: readonly PreparedToolDefinition[], limit: number): PreparedToolDefinition[] {
  const text = normalize(query)
  const exact = available.find(tool => normalize(tool.name) === text)
  if (exact) return [exact]
  const intent = text.replace(/^(?:请|帮我|please )+/u, '').trim()
  const intentTokens = tokens(intent)
  // 画布便签属于画布域，避免仅因名称含 note 而让创建操作压过搜索操作。
  if (intentTokens.has('canvas')) intentTokens.delete('note')
  const terms = [...intentTokens]
  const objects = terms.filter(term => !verbs.has(term))
  const domain = terms.includes('canvas') ? 'canvas' : terms.includes('note') ? 'note' : ''
  return available.map(tool => {
    const definition = publicDefinition(tool)
    const name = tokens(tool.name)
    const description = tokens(typeof definition.description === 'string' ? definition.description : '')
    const direct = toolKeywords.get(tool.name)?.includes(intent)
    const weight = (term: string) => name.has(term) ? 10 : description.has(term) ? 3 : 0
    // 有对象时，单靠“查、列出”等操作词不能入围。纯操作仍可查询。
    if (!direct && objects.length && !objects.some(term => !/^\p{Script=Han}$/u.test(term) && weight(term))) return { tool, score: 0 }
    const score = terms.reduce((n, term) => n + weight(term) * (verbs.has(term) ? 1 : 2), direct ? 100 : 0)
    return { tool, score: score && domain && tool.name.startsWith(domain + '_') ? score + 12 : score }
  }).filter(match => match.score > 0).sort((a,b) => b.score - a.score)
    .slice(0, limit).map(match => match.tool)
}

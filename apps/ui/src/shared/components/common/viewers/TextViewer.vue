<template>
  <div ref="viewerRoot" class="tv-wrap" :style="{ '--tv-font-size': props.fontSize + 'px' }">
    <DocumentFindBar v-if="findAvailable" ref="findBar" v-model="findQuery"
      :open="findOpen" :current="findCurrent" :total="findTotal"
      :can-edit="isMarkdownFile && editable && !editing"
      @open="openFind" @close="closeFind()" @step="stepFind" @edit="startEdit" />
    <div v-if="loading" class="tv-status">
      <div class="tv-spinner" />
      <span>{{ t('viewerUi.loading') }}</span>
    </div>
    <div v-else-if="error" class="tv-status tv-error">
      <Icon name="status.warning" :size="28" style="opacity:.5" />
      <span>{{ error }}</span>
    </div>
    <TextViewerHtmlPane
      v-else-if="isHtmlFile"
      v-model:mode="htmlMode"
      :text="editText"
      :loading="loading"
      :show-refresh="sourceText === null"
      :file-context="fileContext"
      :load-relative-images="loadRelativeImages"
      @refresh="emit('refresh')"
    >
      <template #source>
        <div class="tv-edit-cm-wrap">
          <Codemirror
            v-model="editText" :extensions="cmExtensions" :disabled="!canEditContent" :indent-with-tab="true"
            @ready="onCmReady" @change="scheduleAutoSave"
          />
        </div>
        <span v-if="saveError" class="tv-edit-error" role="alert">{{ saveError }}</span>
      </template>
    </TextViewerHtmlPane>
    <!-- 代码类扩展名：直接就是 CodeMirror，没有单独的只读预览态——它本身就能当预览用
         （虚拟滚动+增量分词，大文件不卡）。真实文件可编辑，改动自动保存（防抖）；聊天附件等
         非真实文件只读（:disabled，CodeMirror 自己处理成 editable:false + readOnly:true）。 -->
    <template v-else-if="isCodeExt">
      <div class="tv-edit-cm-wrap">
        <Codemirror
          v-model="editText" :extensions="cmExtensions" :disabled="!canEditContent" :indent-with-tab="true"
          @ready="onCmReady" @change="scheduleAutoSave"
        />
      </div>
      <span v-if="saveError" class="tv-edit-error" role="alert">{{ saveError }}</span>
    </template>
    <!-- Markdown 编辑复用 CodeMirror 的语法高亮。 -->
    <template v-else-if="editing && isMarkdownFile">
      <div class="tv-edit-cm-wrap" @keydown.capture="onMarkdownSaveKey">
        <Codemirror
          v-if="mdEditorReady"
          v-model="editText" :extensions="cmExtensions" :disabled="!canEditContent || saving"
          @ready="onCmReady"
        />
        <div v-else class="tv-editor-loading">{{ t('viewerUi.markdownHighlighting') }}</div>
      </div>
      <div class="tv-edit-bar">
        <span v-if="saveError" class="tv-edit-error">{{ saveError }}</span>
        <button class="tv-edit-btn" :disabled="saving" @click="cancelEdit">{{ t('viewerUi.cancel') }}</button>
        <button class="tv-edit-btn tv-edit-save" :disabled="saving" @click="saveEdit">{{ saving ? t('viewerUi.saving') : t('viewerUi.save') }}</button>
      </div>
    </template>
    <div v-else ref="tvScroll" class="tv-scroll" @scroll="onScroll">
      <!-- Markdown 渲染；txt/代码类扩展名走上面的 CodeMirror，不会落到这里 -->
      <div v-if="mdHtml" ref="mdRoot" class="tv-md" v-html="mdHtml" @click="onMdClick" />
    </div>
    <SelectionToolbar v-if="pathFile || fileContext?.filePath" :read="readFileSelection" />
  </div>
</template>

<script setup lang="ts">
import type { EditorView } from '@codemirror/view'
import { ref, shallowRef, watch, nextTick, computed, defineAsyncComponent, onMounted, onBeforeUnmount, type PropType } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import DocumentFindBar from './DocumentFindBar.vue'
import { useDocumentFind } from './useDocumentFind'
import SelectionToolbar from '../selection/SelectionToolbar.vue'
import { readRenderedSelection } from '../selection/selectionDraft'
import Icon from '@/components/common/icons/Icon.vue'
import TextViewerHtmlPane from './TextViewerHtmlPane.vue'
import {
  applyMarkdownBlockHighlight,
  clearMarkdownBlockHighlight,
  copyCodeToClipboard,
  escHtml,
  makeTasksInteractiveHtml,
  renderTextViewerMarkdown,
  toggleTaskLine,
  type MarkdownBlockLineRange,
} from './textViewerMarkdown'
import { filesApi } from '@/services/api'
import { usePathFileAccess } from '@/services/pathFileAccess'
import { getAccountBoundaryEpoch } from '@/utils/accountBoundary'
import { DEFAULT_DOCUMENT_FONT_SIZE } from '@/utils/documentFontSizePreference'
import { sanitizeHtml, splitYamlFrontmatter } from '@/utils/markdown'
import {
  downloadMarkdownMathPng,
  renderMarkdownMath,
  toggleMarkdownMathSource,
  type MarkdownMathLabels,
} from '@/utils/chart/math'
import { createMarkdownTableViewport, wrapMarkdownTablesForScroll } from '../content/markdownTableViewport'
import { cleanupMarkdownMermaid, createMermaidRenderLabels, renderMarkdownMermaid } from '@/utils/chart/mermaidRenderer'
import { useFilesCacheStore } from '@/stores/filesCache'
import { usePreviewStore, isPreviewable, isTextMime, isImageExt, type PreviewFile } from '@/stores/preview'
import { useUiStore } from '@/stores/ui'
import { isRelativeFileLink } from '@/utils/fileLinks'
import { groupRelativeImages, previewImageBatches, previewImageData } from '@/utils/htmlPreview'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'

const pathFilesApi = usePathFileAccess()

const { t, locale } = useI18n()
function createMathLabels(): MarkdownMathLabels {
  return {
    copy: t('chatUi.copy'), copied: t('chatUi.copied'), downloadPng: t('mermaidUi.formulaDownload'),
    showSource: t('mermaidUi.formulaSource'), showRendered: t('mermaidUi.formulaRendered'),
    renderFailed: t('mermaidUi.formulaRenderFailed'),
  }
}

// CodeMirror 全部延迟加载：TextViewer 从 FloatPreviewWindow 静态引入，FloatPreviewWindow
// 又从 DefaultLayout 静态引入（基本每个登录页都会经过这条链路）——顶层 import codemirror/
// vue-codemirror 会把这些包打进所有用户都要下载的主 chunk，不管有没有用过预览/编辑。跟这个
// 文件里 hljs/marked 已有的做法一致，只在真正点了「编辑」且是代码类扩展名时才动态加载。
const Codemirror = defineAsyncComponent(() => import('vue-codemirror').then(m => m.Codemirror))
let CM: any = null   // 加载完后缓存 { EditorView, basicSetup }，见 ensureCm()

const props = defineProps({
  blobUrl:  { type: String, default: null },
  ext:      { type: String, default: null },
  fontSize: { type: Number, default: DEFAULT_DOCUMENT_FONT_SIZE },
  // 文件标识：滚动位置按它存进 localStorage，刷新（重载/组件重建）后据此还原
  fileKey:  { type: String, default: null },
  // 文件库预览时用于解析 Markdown 相对链接；聊天附件等非文件库内容不传此值。
  fileContext: { type: Object as PropType<PreviewFile | null>, default: null },
  // 虚拟文档（例如用户人格文件）不属于文件库，但复用同一套 Markdown 预览/编辑器。
  sourceText: { type: String, default: null },
  saveSource: { type: Function as PropType<(content: string) => Promise<void> | void>, default: null },
  readOnly: { type: Boolean, default: false },
})

const emit = defineEmits<{
  'content-saved': [content: string, fileKey: string | null, version?: number]
  refresh: []
}>()

const contentVersions = new Map<string, number>()
const contentSaveQueues = new Map<string, Promise<void>>()
function initialContentVersion(filePath: string): number {
  const cached = contentVersions.get(filePath)
  if (cached != null) return cached
  if (props.fileContext?.filePath === filePath && props.fileContext?.version != null) {
    contentVersions.set(filePath, props.fileContext.version)
    return props.fileContext.version
  }
  throw new Error('缺少文件版本，请重新打开文件后再保存')
}
function saveFileContent(filePath: string, content: string) {
  initialContentVersion(filePath)
  const previous = contentSaveQueues.get(filePath) ?? Promise.resolve()
  const request = previous.then(async () => {
    const saved = await filesApi.saveContent(filePath, content, initialContentVersion(filePath))
    contentVersions.set(filePath, saved.version)
    filesCache.updateFile(filePath, saved)
    emit('content-saved', content, filePath, saved.version)
    return saved
  })
  contentSaveQueues.set(filePath, request.then(() => undefined, () => undefined))
  return request
}

const router = useRouter()
const previewStore = usePreviewStore()
const uiStore = useUiStore()
const filesCache = useFilesCacheStore()

const viewerRoot = ref<HTMLElement | null>(null)
const tvScroll = ref<HTMLElement | null>(null)   // .tv-scroll 滚动容器
const mdRoot = ref<HTMLElement | null>(null)
let themeObserver: MutationObserver | null = null

let tableControls: ReturnType<typeof createMarkdownTableViewport> | undefined
let tableContent: HTMLElement | null = null
function refreshTableControls() {
  if (mdRoot.value !== tableContent) {
    tableControls?.dispose()
    tableControls = undefined
    tableContent = mdRoot.value
  }
  if (!tableContent || !viewerRoot.value || !tvScroll.value) return
  wrapMarkdownTablesForScroll(tableContent)
  tableControls ??= createMarkdownTableViewport(viewerRoot.value, tableContent, tvScroll.value)
  tableControls.refresh()
}

// 关闭后重开仍可使用旧的阅读记录；同次刷新优先使用当前视口的实时位置。
const _posKey = () => (props.fileKey != null ? 'tvpos:' + props.fileKey : null)
let _saveQueued = false
let loadRevision = 0
let pendingScroll: { top: number; left: number } | undefined
let hasLoadedText = false

function onScroll() {
  const viewport = tvScroll.value
  const key = _posKey()
  if (!key || !viewport || _saveQueued) return
  _saveQueued = true
  requestAnimationFrame(() => {
    _saveQueued = false
    if (viewport !== tvScroll.value || key !== _posKey()) return
    try { localStorage.setItem(key, String(Math.round(viewport.scrollTop))) } catch {}
  })
}

function restoreTextScroll(viewport: HTMLElement | null | undefined) {
  if (!viewport || !pendingScroll) return
  viewport.scrollTop = pendingScroll.top
  viewport.scrollLeft = pendingScroll.left
  pendingScroll = undefined
}

// 常见扩展名保留语法高亮；未知但被后端标为 text/* 的自定义文件也走同样的文本编辑能力。
const EDITABLE_EXTS = new Set([
  'md', 'txt', 'json', 'csv', 'yaml', 'yml', 'log', 'py', 'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx',
  'vue', 'html', 'htm', 'css', 'scss', 'java', 'go', 'rs', 'c', 'cpp', 'h', 'hpp', 'sh',
  'sql', 'xml', 'toml', 'ini', 'conf', 'env', 'example', 'tex', 'lrc', 'srt', 'ass', 'ssa', 'vtt',
  'sub', 'sbv', 'smi', 'ttml', 'dfxp', 'scc', 'cue', 'm3u', 'm3u8', 'pls',
])
// 新增的歌词/字幕与未知扩展名支持只读预览；后端正文保存接口尚未开放这些扩展名。
const READ_ONLY_TEXT_EXTS = new Set([
  'lrc', 'srt', 'ass', 'ssa', 'vtt', 'sub', 'sbv', 'smi', 'ttml', 'dfxp', 'scc',
  'cue', 'm3u', 'm3u8', 'pls',
])

// 扩展名 → CodeMirror 语言扩展的按需 loader（编辑用，跟 highlight.js 的语言加载器是两套独立映射：
// CM6 按语言拆成独立小包，命名和覆盖范围跟 highlight.js 不是一一对应，且 CM6 官方包覆盖了 hljs 这边
// 没接的 java/go/rust/cpp/sql，编辑时能比只读预览多几种语言的高亮）。没在这张表里的扩展名
// （csv/log/toml/ini/conf/env/tex）用 CodeMirror 编辑但不高亮，比之前退回纯 textarea 依然要好
// （撤销栈、多光标、大文件不卡这些能力还在，只是没有配色）。
const CM_LANG_LOADERS: Record<string, (source?: string) => Promise<any>> = {
  JS:   () => import('@codemirror/lang-javascript').then(m => m.javascript()),
  JSX:  () => import('@codemirror/lang-javascript').then(m => m.javascript({ jsx: true })),
  TS:   () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true })),
  TSX:  () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true, jsx: true })),
  PY:   () => import('@codemirror/lang-python').then(m => m.python()),
  CSS:  () => import('@codemirror/lang-css').then(m => m.css()),
  SCSS: () => import('@codemirror/lang-css').then(m => m.css()),
  HTML: () => import('@codemirror/lang-html').then(m => m.html()),
  HTM:  () => import('@codemirror/lang-html').then(m => m.html()),
  VUE:  () => import('@codemirror/lang-html').then(m => m.html()),   // 没有成熟的 vue SFC 语言包，html 近似
  JSON: () => import('@codemirror/lang-json').then(m => m.json()),
  YAML: () => import('@codemirror/lang-yaml').then(m => m.yaml()),
  YML:  () => import('@codemirror/lang-yaml').then(m => m.yaml()),
  XML:  () => import('@codemirror/lang-xml').then(m => m.xml()),
  SQL:  () => import('@codemirror/lang-sql').then(m => m.sql()),
  JAVA: () => import('@codemirror/lang-java').then(m => m.java()),
  GO:   () => import('@codemirror/lang-go').then(m => m.go()),
  RS:   () => import('@codemirror/lang-rust').then(m => m.rust()),
  C:    () => import('@codemirror/lang-cpp').then(m => m.cpp()),
  CPP:  () => import('@codemirror/lang-cpp').then(m => m.cpp()),
  H:    () => import('@codemirror/lang-cpp').then(m => m.cpp()),
  HPP:  () => import('@codemirror/lang-cpp').then(m => m.cpp()),
  SH:   () => Promise.all([import('@codemirror/legacy-modes/mode/shell'), import('@codemirror/language')])
                .then(([{ shell }, { StreamLanguage }]) => StreamLanguage.define(shell)),
  MD:   async (source = '') => {
    const [{ markdown }, { LanguageDescription, LanguageSupport, StreamLanguage }] = await Promise.all([
      import('@codemirror/lang-markdown'),
      import('@codemirror/language'),
    ])
    const language = (name: string, alias: string[], load: () => Promise<any>) =>
      LanguageDescription.of({ name, alias, load })
    const codeLanguages = [
      language('javascript', ['js', 'mjs', 'cjs', 'jsx'], () => import('@codemirror/lang-javascript').then(m => m.javascript())),
      language('typescript', ['ts', 'mts', 'cts', 'tsx'], () => import('@codemirror/lang-javascript').then(m => m.javascript({ typescript: true }))),
      language('python', ['py'], () => import('@codemirror/lang-python').then(m => m.python())),
      language('json', [], () => import('@codemirror/lang-json').then(m => m.json())),
      language('css', [], () => import('@codemirror/lang-css').then(m => m.css())),
      language('html', ['xml'], () => import('@codemirror/lang-html').then(m => m.html())),
      language('yaml', ['yml'], () => import('@codemirror/lang-yaml').then(m => m.yaml())),
      language('sql', [], () => import('@codemirror/lang-sql').then(m => m.sql())),
      language('shell', ['bash', 'sh'], () => import('@codemirror/legacy-modes/mode/shell')
        .then(({ shell }) => new LanguageSupport(StreamLanguage.define(shell)))),
    ]
    const fencedNames = [...source.matchAll(/```\s*([\w+#-]+)/g)].map(match => match[1].toLowerCase())
    await Promise.all(codeLanguages
      .filter(description => fencedNames.some(name => description.alias.includes(name) || description.name === name))
      .map(description => description.load()))
    return markdown({ codeLanguages })
  },
}

const mdHtml      = ref<string | null>(null)
const rawText     = ref('')   // 源文本（md 勾选任务框改写 [ ]↔[x]、md 编辑模式的保存基于这个）
let markdownBodyStartLine = 0
// 文件库正文按 filePath 保存；聊天附件和虚拟文档使用各自的内容入口。
const isRealFile = computed(() => typeof props.fileContext?.filePath === 'string' && !!props.fileContext.filePath)
const isVirtualDocument = computed(() => props.sourceText !== null && !!props.saveSource)
const pathFile = computed(() => props.fileContext?.workspaceFile)
const isStoredFile = computed(() => isRealFile.value || !!pathFile.value)
const isEditableDocument = computed(() => isStoredFile.value || isVirtualDocument.value)
const canEditContent = computed(() => isEditableDocument.value && !props.readOnly && !READ_ONLY_TEXT_EXTS.has((props.ext || '').toLowerCase()))
// 可交互勾选 = md 文件 + 真实文件
const savable  = computed(() => /^(md|markdown)$/i.test(props.ext || '') && isStoredFile.value && !props.readOnly)
// 可编辑 = 后端认得的文本类扩展名 + 真实文件（md 走「编辑」按钮切换态用得到；txt/代码类扩展名
// 不看这个——它们不管是不是真实文件都直接显示 CodeMirror，只是能不能保存的区别，见 isCodeExt）
// 无扩展名文件（.gitignore/.env 等点文件）同属纯文本：没有 ext 也没有 MIME 可判，直接放行。
const isTextDocument = computed(() =>
  !!pathFile.value || !(props.ext || '').trim() ||
  EDITABLE_EXTS.has((props.ext || '').toLowerCase()) || isTextMime(props.fileContext?.mimeType))
const editable = computed(() => isTextDocument.value && canEditContent.value)
const isMarkdownFile = computed(() => /^(md|markdown)$/i.test(props.ext || ''))
const isHtmlFile = computed(() => /^(html|htm)$/i.test(props.ext || ''))
const htmlMode = ref<'preview' | 'source'>('preview')
// 代码/纯文本扩展名（txt 并入 CodeMirror 路径，见 2026-09-03：txt 没有预览价值，还顺带拿到
// 行号、撤销栈和自动保存）：不分真实文件/聊天附件、不分编辑/预览，一律直接显示 CodeMirror。
// 只有 md 保留「渲染预览 + 编辑」双视图——渲染后的排版本身就是预览价值。
const isCodeExt = computed(() => {
  return isTextDocument.value && !isMarkdownFile.value
})
const loading     = ref(false)
const error       = ref<string | null>(null)

// ── 编辑模式：仅 md 有「渲染预览 + 编辑」切换态；txt/代码类见 isCodeExt（没有切换态） ──
const editing   = ref(false)
const mdEditorReady = ref(false)
const editText  = ref('')
const saving    = ref(false)
const saveError = ref('')

// CodeMirror 通过对象身份定位文档节点，选区查询不能让 Vue 深度代理视图树。
const cmView = shallowRef<EditorView | null>(null)
const cmExtensions = ref<any[]>([])     // 基础扩展 + 按需加载的语言扩展（CM6 扩展类型复杂，标 any）
let sourceLocator: typeof import('./sourceLines') | undefined
let editorFind: typeof import('./documentFindEditor') | undefined
const findAvailable = computed(() => !loading.value && !error.value && !isHtmlFile.value && (isMarkdownFile.value || isCodeExt.value))
const { bar: findBar, open: findOpen, query: findQuery, current: findCurrent, total: findTotal,
  show: openFind, close: closeFind, step: stepFind } = useDocumentFind({
  available: findAvailable, root: viewerRoot, markdown: mdRoot, viewport: tvScroll, editor: cmView,
  content: () => isMarkdownFile.value && !editing.value ? mdHtml.value : editText.value,
  fileKey: () => props.fileKey,
  editorMarks: (...args) => editorFind?.updateEditorFind(...args),
})
let cmLoadSeq = 0

// vue-codemirror 的 <Codemirror> 组件内部本来就默认带了一份 basicSetup（含行号+代码折叠两个
// gutter），跟组件本身无关、不受 :extensions 传参影响；不要自己再传 basicSetup（或任何行号类
// 扩展），只在 :extensions 里加主题和语法高亮配色，行号/折叠/撤销栈交给组件内置的那份就够。
async function ensureCm() {
  if (!CM) {
    const [{ EditorView, keymap }, { syntaxHighlighting }, { classHighlighter }] = await Promise.all([
      import('@codemirror/view'),
      import('@codemirror/language'),
      import('@lezer/highlight'),
    ])
    // 不能设为 fallback：vue-codemirror 的 basicSetup 自带默认高亮，fallback 会让它压过 tok-* 配色。
    CM = { EditorView, keymap, highlighting: syntaxHighlighting(classHighlighter) }
  }
  return CM
}

async function loadCmExtensions(ext: string, source = '') {
  const cm = await ensureCm()
  const [{ acceptCompletion }, find, locator] = await Promise.all([
    import('@codemirror/autocomplete'), import('./documentFindEditor'), import('./sourceLines'),
  ])
  sourceLocator = locator
  editorFind = find
  const theme = cm.EditorView.theme({
    '&': { height: '100%', fontSize: 'var(--tv-font-size)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-content': {
      fontFamily: "var(--font-family-mono)",
      textDecoration: 'none', whiteSpace: 'pre-wrap',
    },
    '.cm-line, .cm-line *': { textDecoration: 'none !important', whiteSpace: 'pre-wrap' },
    '.cm-scroller': { overflow: 'auto' },
  })
  const loader = CM_LANG_LOADERS[(ext || '').toUpperCase()]
  const langExt = loader ? await loader(source) : null
  cmExtensions.value = [theme, cm.EditorView.lineWrapping, cm.highlighting, find.documentFindExtension, locator.sourceLineExtension, ...(langExt ? [langExt] : []),
    // 补全菜单打开时 Tab 接受当前项；没有补全时由 CodeMirror 默认缩进处理。
    cm.keymap.of([{ key: 'Tab', run: acceptCompletion }]),
  ]
}
function readFileSelection() {
  const view = cmView.value
  const file = pathFile.value
  const filePath = props.fileContext?.filePath
  if (!file && !filePath) return null
  const resolve = async () => {
    const target = file ?? (filePath ? (await filesApi.location(filePath)).pathFile : undefined)
    if (!target) throw new Error(t('mindUi.referenceMissing'))
    return pathFilesApi.reference(target)
  }
  if (!view?.hasFocus || !viewerRoot.value?.contains(view.dom)) {
    const snapshot = readRenderedSelection(mdRoot.value)
    return snapshot && { ...snapshot, location: file?.relativePath ?? filePath!, resolve }
  }
  const { from, to, empty } = view.state.selection.main
  const rect = view.coordsAtPos(from)
  if (empty || !rect) return null
  const doc = view.state.doc
  const first = doc.lineAt(from)
  const last = doc.lineAt(to)
  return {
    position: { x: rect.left, y: rect.top },
    location: `${file?.relativePath ?? filePath}:${first.number}:${from - first.from + 1}–${last.number}:${to - last.from + 1}`,
    content: doc.sliceString(from, to),
    unsaved: doc.toString() !== rawText.value,
    version: filePath ? contentVersions.get(filePath) ?? props.fileContext?.version : undefined,
    resolve,
  }
}

watch(() => props.fileContext?.sourceLines, lines => {
  if (loading.value) return
  if (lines && isHtmlFile.value && htmlMode.value !== 'source') htmlMode.value = 'source'
  else if (isMarkdownFile.value && !editing.value) void nextTick(() => applyMarkdownSourceHighlight(lines))
  else if (cmView.value) sourceLocator?.revealSourceLines(cmView.value, lines)
})

function onCmReady({ view }: { view: EditorView }) {
  cmView.value = view
  const revision = loadRevision
  requestAnimationFrame(() => {
    if (revision !== loadRevision || cmView.value !== view) return
    if (props.fileContext?.sourceLines) sourceLocator?.revealSourceLines(view, props.fileContext.sourceLines)
    else restoreTextScroll(view.scrollDOM)
  })
}

// 代码文件自动保存（防抖，改一下等 800ms 没有新改动再存，不是敲一个字符存一次）。fileKey/待存
// 内容在「排队时」（每次改动都会重新排一次）就地闭包捕获，不是等定时器触发才现读——就算这中间
// 文件被切走（props.fileKey/editText 已经变成新文件的），排队中的这次还是会把旧文件的旧内容存
// 到旧文件自己的 id 上，不会存错文件。没有保存中/已保存的 UI 提示；失败后在编辑器内显示错误。
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null

function scheduleAutoSave(content = editText.value) {
  if (!canEditContent.value || !isStoredFile.value) return
  if (autoSaveTimer) clearTimeout(autoSaveTimer)
  const save = captureStoredFileSave()
  autoSaveTimer = setTimeout(() => { autoSaveTimer = null; void doAutoSave(save, content) }, 800)
}
let pathSaveQueue = Promise.resolve()
function captureStoredFileSave(): (content: string) => Promise<unknown> {
  const target = pathFile.value
  const filePath = props.fileContext?.filePath ?? ''
  if (!target) {
    if (!filePath) throw new Error('文件路径不可用')
    return content => saveFileContent(filePath, content)
  }
  const epoch = getAccountBoundaryEpoch()
  return content => {
    const request = pathSaveQueue.then(() => {
      if (epoch !== getAccountBoundaryEpoch()) return
      return pathFilesApi.saveText(target, content)
    })
    pathSaveQueue = request.then(() => undefined, () => undefined)
    return request
  }
}
async function doAutoSave(save: (content: string) => Promise<unknown>, content: string) {
  try {
    await save(content)
    saveError.value = ''
    rawText.value = content
  } catch (e) {
    saveError.value = '自动保存失败：' + (e instanceof Error ? e.message : '未知错误')
  }
}

// md 的预览/编辑双视图是两套独立 DOM，进出编辑态要把滚动位置对上：md 渲染成 HTML 后跟源码
// 行号没有线性对应关系（标题/段落/代码块各自高度不同），只能按滚动比例（scrollTop / 可滚动
// 距离）估算。
let scrollFrac = 0
let taskCheckboxStates: Map<number, boolean> | null = null

function captureTaskCheckboxStates() {
  const root = mdRoot.value
  if (!root) return null
  return new Map([...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-task]')]
    .map(checkbox => [Number(checkbox.dataset.task), checkbox.checked] as const))
}

function restoreTaskCheckboxStates() {
  const root = mdRoot.value
  if (!root || !taskCheckboxStates) return
  for (const checkbox of root.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-task]')) {
    const checked = taskCheckboxStates.get(Number(checkbox.dataset.task))
    if (checked !== undefined) checkbox.checked = checked
  }
  taskCheckboxStates = null
}

function captureScroll(el: HTMLElement | null) {
  if (!isMarkdownFile.value || !el) return
  const max = el.scrollHeight - el.clientHeight
  scrollFrac = max > 0 ? el.scrollTop / max : 0
}
function applyScroll(el: HTMLElement | null) {
  if (!el || !isMarkdownFile.value) return
  const max = el.scrollHeight - el.clientHeight
  el.scrollTop = max > 0 ? scrollFrac * max : 0
}

function focusMarkdownEditor() {
  cmView.value?.focus()
}

async function startEdit() {
  captureScroll(tvScroll.value)
  taskCheckboxStates = captureTaskCheckboxStates()
  editText.value = rawText.value
  saveError.value = ''
  cmView.value = null
  mdEditorReady.value = false
  const loadSeq = ++cmLoadSeq
  editing.value = true
  await loadCmExtensions('MD', editText.value)
  if (loadSeq !== cmLoadSeq || !editing.value) return
  mdEditorReady.value = true
  await nextTick()
  if (loadSeq === cmLoadSeq && editing.value) focusMarkdownEditor()
}
function cancelEdit() {
  captureScroll(tvScroll.value)
  cmLoadSeq++
  cmView.value = null
  mdEditorReady.value = false
  editing.value = false
  nextTick(() => {
    restoreTaskCheckboxStates()
    applyScroll(tvScroll.value)
  })
}
function onMarkdownSaveKey(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 's') return
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat && !event.isComposing) void saveEdit()
}

async function saveEdit() {
  if (saving.value || !canEditContent.value) return
  saving.value = true
  saveError.value = ''
  try {
    captureScroll(tvScroll.value)
    if (isVirtualDocument.value) {
      await props.saveSource?.(editText.value)
    } else {
      await captureStoredFileSave()(editText.value)
    }
    await processText(editText.value, props.ext)
    cmLoadSeq++
    mdEditorReady.value = false
    cmView.value = null
    editing.value = false
    taskCheckboxStates = null
    await nextTick()
    applyScroll(tvScroll.value)
  } catch (e) {
    saveError.value = '保存失败：' + ((e instanceof Error ? e.message : '') || '未知错误')
  } finally {
    saving.value = false
  }
}

let markdownBlockLines: MarkdownBlockLineRange[] = []
let markdownHighlightTimer: ReturnType<typeof setTimeout> | undefined

function applyMarkdownSourceHighlight(lines: { start: number; end: number } | undefined) {
  if (markdownHighlightTimer) {
    clearTimeout(markdownHighlightTimer)
    markdownHighlightTimer = undefined
  }
  applyMarkdownBlockHighlight(mdRoot.value, markdownBlockLines, markdownBodyStartLine, lines)
  if (!lines || !markdownBlockLines.length) return
  markdownHighlightTimer = setTimeout(() => {
    markdownHighlightTimer = undefined
    clearMarkdownBlockHighlight(mdRoot.value)
  }, 1900)
}

function renderMermaidBlocks(): Promise<void> {
  return renderMarkdownMermaid(mdRoot.value, createMermaidRenderLabels(t))
}

async function toggleTask(idx: number, cb: HTMLInputElement) {
  const next = toggleTaskLine(rawText.value, markdownBodyStartLine, idx, cb.checked)
  if (next === null) return
  const before = rawText.value
  rawText.value = next
  try {
    await captureStoredFileSave()(rawText.value)
  } catch {
    rawText.value = before
    cb.checked = !cb.checked
  }
}

async function onMdClick(e: MouseEvent) {
  const clickTarget = e.target as HTMLElement
  const mathDownloadButton = clickTarget.closest('.md-math-download-btn') as HTMLButtonElement | null
  if (mathDownloadButton) {
    e.preventDefault()
    const formula = mathDownloadButton.closest('.md-math-block')?.querySelector<HTMLElement>('.md-math-result')
      ?? mathDownloadButton.closest('.md-math-copy-wrap')?.querySelector<HTMLElement>('.katex')
    if (!formula) return
    try {
      await downloadMarkdownMathPng(formula)
    } catch (error) {
      showAppError(t(error instanceof Error && error.message === 'png_too_large'
        ? 'mermaidUi.formulaPngTooLarge' : 'mermaidUi.formulaDownloadFailed'))
    }
    return
  }
  const mathSourceButton = clickTarget.closest('.md-math-source-toggle-btn') as HTMLButtonElement | null
  if (mathSourceButton) {
    e.preventDefault()
    toggleMarkdownMathSource(mathSourceButton)
    return
  }
  const mathCopyButton = clickTarget.closest('.md-math-copy-btn') as HTMLButtonElement | null
  if (mathCopyButton) {
    e.preventDefault()
    const source = mathCopyButton.dataset.mathSource || ''
    if (source && await copyCodeToClipboard(source)) {
      const originalIcon = mathCopyButton.innerHTML
      const copiedLabel = mathCopyButton.dataset.copiedLabel || t('chatUi.copied')
      mathCopyButton.textContent = '✓'
      mathCopyButton.title = copiedLabel
      mathCopyButton.setAttribute('aria-label', copiedLabel)
      setTimeout(() => {
        mathCopyButton.innerHTML = originalIcon
        mathCopyButton.title = mathCopyButton.dataset.copyLabel || t('chatUi.copy')
        mathCopyButton.setAttribute('aria-label', mathCopyButton.title)
      }, 1200)
    }
    return
  }
  const cb = (e.target as HTMLElement).closest('input[type="checkbox"][data-task]') as HTMLInputElement | null
  if (cb) { toggleTask(Number(cb.dataset.task), cb); return }   // 不 preventDefault：原生勾选即时显示
  const btn = (e.target as HTMLElement).closest('.md-copy-btn') as HTMLElement | null
  if (btn) {
    const code = btn.closest('.md-pre')?.querySelector('code')?.textContent ?? ''
    if (await copyCodeToClipboard(code)) {
      btn.classList.add('md-copied')
      setTimeout(() => btn.classList.remove('md-copied'), 2000)
    }
    return
  }

  const anchor = (e.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null
  if (!anchor) return
  const href = anchor.getAttribute('href')
  if (!href || !isRelativeFileLink(href)) return
  const nativeOpen = pathFilesApi.openRelativePreview?.(href)
  if (nativeOpen) {
    e.preventDefault()
    try { await nativeOpen }
    catch (error) { showAppError(errorMessage(error)) }
    return
  }
  const fileContext = props.fileContext
  let source = fileContext?.workspaceFile
  if (!source && typeof fileContext?.filePath === 'string' && pathFilesApi.resolveRelative) {
    e.preventDefault()
    source = (await filesApi.location(fileContext.filePath).catch(() => null))?.pathFile
  }
  if (source && pathFilesApi.resolveRelative) {
    e.preventDefault()
    const resolved = await pathFilesApi.resolveRelative(source, [href]).catch(() => [])
    const folder = resolved[0]?.folder
    if (folder) {
      e.preventDefault()
      uiStore.pendingFileTarget = { kind: 'folder', pathFile: { directoryId: source.directoryId, relativePath: folder.relativePath, directoryName: '' } }
      await router.push('/files')
      return
    }
    const file = resolved[0]?.file
    if (!file) return
    const ext = file.name.split('.').pop() || ''
    const target = { directoryId: source.directoryId, relativePath: file.relativePath }
    if (!isPreviewable(ext, null)) { await pathFilesApi.download(target); return }
    previewStore.open({ displayName: file.name, ext, workspaceFile: target }, null, true)
    return
  }
  return
}

// 把一段文本渲染成 mdHtml（首次加载、md 编辑保存后重渲都走这条）。txt/代码类扩展名不在这里
// 处理——它们直接显示 CodeMirror，没有只读渲染，见 isCodeExt。
async function processText(text: string, ext: string, current = () => true) {
  if (/^(md|markdown)$/i.test(ext || '')) {
    const { body, bodyStartLine, entries } = splitYamlFrontmatter(text)
    const frontmatterHtml = entries.length
      ? `<table class="md-frontmatter"><tbody>${entries.map(({ key, value }) => `<tr><th>${escHtml(key)}</th><td>${escHtml(value)}</td></tr>`).join('')}</tbody></table>`
      : ''
    const { html, blockLines } = await renderTextViewerMarkdown(body)
    if (!current()) return
    markdownBlockLines = blockLines
    markdownBodyStartLine = bodyStartLine
    rawText.value = text
    const nextHtml = makeTasksInteractiveHtml(`${sanitizeHtml(frontmatterHtml)}${html}`, savable.value)
    // 外部更新确实替换预览时才释放旧图片，编辑返回则复用相同路径。
    if (mdRoot.value && mdHtml.value !== nextHtml) releaseMdImages()
    mdHtml.value = nextHtml
    await renderMermaidBlocks()
  } else if (current()) {
    rawText.value = text
    mdHtml.value = null
    markdownBodyStartLine = 0
  }
}

// ── md 相对路径图片 → 文件库 blob ─────────────────────────────
// md 文件经 API 读出，`./docs/assets/x.png` 这类相对 src 只能对着页面 URL 解析
// （/files/docs/assets/...），必然裂图。这里复用授权路径解析
// 把相对 src 定位到同库兄弟文件，换成 download 端点的 blob URL。
// 外链（http/https）、协议链接和绝对路径不碰，交给浏览器原行为。
// 编辑往返时保留当前文档仍引用的图片，避免重新挂载后先出现裂图再撑开正文。
const mdImageSources = new Map<string, string>()
let imageEpoch = getAccountBoundaryEpoch()

function releaseMdImages(keep?: Map<string, HTMLImageElement[]>) {
  for (const [path, url] of mdImageSources) {
    if (keep?.has(path)) continue
    if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    mdImageSources.delete(path)
  }
}

async function loadRelativeImages(
  images: Map<string, HTMLImageElement[]>, signal: AbortSignal,
  apply: (images: HTMLImageElement[], blob: Blob, path: string) => void | Promise<void>,
) {
  const context = props.fileContext
  if (!images.size || !context || !pathFilesApi.resolveRelative) return
  const epoch = getAccountBoundaryEpoch()
  const current = () => !signal.aborted && epoch === getAccountBoundaryEpoch()
  let source = context.workspaceFile
  if (!source && context.filePath)
    source = (await filesApi.location(context.filePath).catch(() => null))?.pathFile
  if (!source) return
  const { directoryId } = source
  for (const batch of previewImageBatches(images.keys())) {
    if (!current()) return
    const resolved = await pathFilesApi.resolveRelative(source, batch).catch(() => [])
    if (!current()) return
    await Promise.allSettled(resolved.map(async ({ path, file }) => {
      const targets = images.get(path)
      if (!targets || !file || file.name.lastIndexOf('.') < 1 || !isImageExt(file.name.split('.').pop() || '')) return
      const response = await fetch(pathFilesApi.contentUrl({ directoryId, relativePath: file.relativePath }), {
        credentials: 'include', cache: 'no-cache', redirect: 'error', signal,
      })
      if (!response.ok || !current()) return
      const blob = await response.blob()
      if (current() && blob.type.startsWith('image/')) await apply(targets, blob, path)
    }))
  }
}

function resolveMdRelativeImages(signal: AbortSignal) {
  const root = mdRoot.value
  if (!root) return
  const images = groupRelativeImages(root.querySelectorAll<HTMLImageElement>('img[src]'))
  const epoch = getAccountBoundaryEpoch()
  releaseMdImages(epoch === imageEpoch ? images : undefined)
  imageEpoch = epoch
  for (const [path, url] of mdImageSources) {
    for (const img of images.get(path) ?? []) img.src = url
    images.delete(path)
  }
  return loadRelativeImages(images, signal, async (targets, blob, path) => {
    const svg = blob.type.split(';')[0] === 'image/svg+xml'
    const data = svg ? await previewImageData(blob) : null
    if (signal.aborted || root !== mdRoot.value || epoch !== getAccountBoundaryEpoch()) return
    const url = data ?? URL.createObjectURL(blob)
    mdImageSources.set(path, url)
    for (const img of targets) if (root.contains(img)) img.src = url
  })
}

watch(() => [props.blobUrl, props.ext, props.sourceText, props.fileKey] as const, async ([url, ext, sourceText, fileKey], previous) => {
  const revision = ++loadRevision
  const current = () => revision === loadRevision
  if (!url && sourceText === null) return
  const sameFile = hasLoadedText && fileKey === previous?.[3] && ext === previous?.[1]
  if (!sameFile) {
    pendingScroll = undefined
  }
  const viewport = sameFile ? tvScroll.value ?? cmView.value?.scrollDOM : null
  if (viewport) pendingScroll = { top: viewport.scrollTop, left: viewport.scrollLeft }
  if (!hasLoadedText) {
    const key = _posKey()
    try {
      const top = key ? Number(localStorage.getItem(key)) : 0
      if (top > 0) pendingScroll = { top, left: 0 }
    } catch {}
  }
  const refreshMarkdown = sameFile && isMarkdownFile.value && mdHtml.value !== null
    && imageEpoch === getAccountBoundaryEpoch()
  if (!refreshMarkdown) {
    releaseMdImages()
    loading.value = true
  }
  error.value     = null
  try {
    let text: string
    if (sourceText !== null) {
      text = sourceText
    } else {
      const res  = await fetch(url as string)
      const buf  = await res.arrayBuffer()
      text = new TextDecoder('utf-8', { fatal: false }).decode(buf)
    }
    if (!current()) return
    // 文件监听也会回送自己的写入。相同正文保留原节点、滚动位置和勾选状态。
    if (refreshMarkdown) {
      if (text === rawText.value || (saving.value && text === editText.value)) {
        pendingScroll = undefined
        return
      }
    }
    editing.value   = false   // 切换文件/重新加载时退出编辑态，别把上一份文件的编辑框留着
    if (!sameFile) htmlMode.value = props.fileContext?.sourceLines ? 'source' : 'preview'
    taskCheckboxStates = null
    cmLoadSeq++
    mdEditorReady.value = false
    cmView.value    = null
    saveError.value = ''

    await processText(text, ext, current)
    if (!current()) return
    if (isCodeExt.value || isHtmlFile.value) {
      // 代码类扩展名没有单独的只读渲染，CodeMirror 直接从 editText 显示——加载完就把内容和
      // 对应语言扩展准备好，不用等用户点什么「编辑」
      editText.value = text
      await loadCmExtensions(ext)
    }
  } catch (e) {
    if (current()) error.value = '读取失败：' + (e instanceof Error ? e.message : e)
  } finally {
    if (current()) loading.value = false
  }
  if (!current()) return
  hasLoadedText = !error.value
  await nextTick()
  if (!current()) return
  if (hasLoadedText && isMarkdownFile.value && !editing.value && props.fileContext?.sourceLines) {
    applyMarkdownSourceHighlight(props.fileContext.sourceLines)
  } else {
    restoreTextScroll(tvScroll.value)
  }
}, { immediate: true })

onMounted(() => {
  // 首次文件加载可能发生在组件挂载前，此时 mdRoot 尚未存在；挂载后补一次 Mermaid 渲染。
  renderMarkdownMath(mdRoot.value, createMathLabels())
  renderMermaidBlocks()
  themeObserver = new MutationObserver(() => renderMermaidBlocks())
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-family'] })

  refreshTableControls()
})

watch(locale, () => renderMermaidBlocks())

// 文件加载期间 .tv-scroll 被 loading 分支暂时移出 DOM；等预览节点真正出现后再渲染图表。
// 相对路径图片的 blob 替换也必须等节点挂载（flush: 'post'）后做，processText 阶段 mdRoot 还是 null。
watch([mdHtml, loading, mdRoot], ([html, isLoading], _, onCleanup) => {
  if (html && !isLoading) {
    renderMarkdownMath(mdRoot.value, createMathLabels())
    renderMermaidBlocks()
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    void resolveMdRelativeImages(controller.signal)
    nextTick(refreshTableControls)
  } else {
    refreshTableControls()
  }
}, { flush: 'post' })

onBeforeUnmount(() => {
  loadRevision++
  if (markdownHighlightTimer) clearTimeout(markdownHighlightTimer)
  themeObserver?.disconnect()
  themeObserver = null
  tableControls?.dispose()
  cleanupMarkdownMermaid(mdRoot.value)
  releaseMdImages()
})
</script>

<style scoped src="./textViewer.css"></style>

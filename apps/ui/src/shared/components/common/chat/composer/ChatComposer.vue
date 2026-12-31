<template>
  <div v-if="previewOnly" class="chat-preview-status" role="status">{{ t('chatUi.desktopPreview') }}</div>
  <div :inert="previewOnly || queueDraftLoading" :aria-busy="queueDraftLoading" ref="inputRowEl" class="chat-input-row" :class="{ 'is-expanded': expanded, 'has-command-menu': commandMenuVisible && filteredCommands.length }">
    <div v-if="pendingAtt.length || attUploading" class="chat-att-row">
      <div v-for="a in pendingAtt" :key="a.attach_id" class="chat-att-chip">
        <button type="button" class="chat-att-open" :title="attachmentName(a)"
          :disabled="!onOpenFile" @click="onOpenFile?.(a)">
          <span v-if="a._thumbUrl && !failedThumbs.has(a._thumbUrl)" class="chat-att-thumb">
            <img :src="a._thumbUrl" alt="" draggable="false" @error="failedThumbs = new Set(failedThumbs).add(a._thumbUrl!)" />
          </span>
          <Icon v-else name="file.document" :size="16" />
          <span class="chat-att-name">{{ attachmentName(a) }}</span>
        </button>
        <button type="button" class="chat-att-x" @click="onRemoveAtt(a)"
          :title="t('chat.remove')" :aria-label="t('chat.remove') + ' ' + attachmentName(a)">
          <Icon name="action.close" :size="12" />
        </button>
      </div>
      <span v-if="attUploading" class="chat-att-chip att-up" role="status" aria-live="polite">
        <Icon class="chat-att-spinner" name="status.loading" :size="14" />
        <span>{{ t('common.status.processing') }}</span>
      </span>
    </div>
    <Transition name="chat-command-pop">
      <div v-if="commandMenuVisible && filteredCommands.length" class="chat-command-menu" role="listbox" :aria-label="t('chat.commandList')">
        <button
          v-for="(item, index) in filteredCommands"
          :key="item.command"
          class="chat-command-item"
          :class="{ active: index === commandIndex }"
          type="button"
          role="option"
          :aria-selected="index === commandIndex"
          @mousedown.prevent
          @mouseenter="commandIndex = index"
          @click="chooseCommand(item)"
        >
          <code>{{ item.command }}</code>
          <span class="chat-command-copy"><strong>{{ commandOptions ? item.label : t(`chat.commands.${item.command.slice(1)}.label`) }}</strong><small>{{ commandOptions ? item.description : t(`chat.commands.${item.command.slice(1)}.description`) }}</small></span>
        </button>
      </div>
    </Transition>
    <ReferenceSuggestMenu
      :show="referencePicker.open"
      :anchor="inputRowEl"
      placement="top"
      :offset-x="expanded ? 42 : 8"
      :owner-z="ownerZ"
      :query="referencePicker.query"
      :items="referenceItems"
      :loading="referenceLoading"
      :active="referenceActive" :partial="referencePartial"
      @choose="chooseReference"
    />
    <ContextMenu :show="!!selectionPreview" :anchor="selectionPreview?.anchor" @close="selectionPreview = null">
      <template v-if="selectionPreview">
        <div class="selection-reference-preview">
          <div>{{ selectionPreview.snapshot.location }}</div>
          <pre>{{ selectionPreview.snapshot.content }}</pre>
        </div>
        <button type="button" class="popup-menu-item" @click="openSelectionSource">{{ t('selectionUi.openSource') }}</button>
      </template>
    </ContextMenu>
    <input ref="fileInput" :accept="fileAccept" type="file" multiple style="display:none" @change="onFilePicked" />
    <div v-if="!recording" class="chat-input-editor" @click="onEditorClick">
      <EditorContent v-if="chatEditor" :editor="chatEditor" />
    </div>
    <div v-else class="rec-bar">
      <span class="rec-indicator">
        <span class="rec-dot" aria-hidden="true"></span>
        <span class="rec-sr-only" role="status">{{ t('chat.recording') }}</span>
        <span class="rec-time">{{ String(Math.floor(recordSecs / 60)).padStart(2, '0') }}:{{ String(recordSecs % 60).padStart(2, '0') }}</span>
      </span>
      <div class="rec-wave" aria-hidden="true">
        <span
          v-for="(level, index) in recordWaveBars"
          :key="index"
          class="rec-wave-bar"
          :class="{ 'is-active': level > 0.04 }"
          :style="{ height: `${Math.max(3, Math.round(level * 22))}px` }"
        ></span>
      </div>
      <div class="rec-actions">
        <button type="button" class="rec-cancel" :title="t('chat.cancel')" :aria-label="t('chat.cancel')" @click="onCancelRecord">
          <Icon name="action.close" :size="14" />
        </button>
        <button type="button" class="send-btn" :title="t('chat.sendRecording')" :aria-label="t('chat.sendRecording')" @click="onStopRecord">
          <Icon name="status.success" :size="14" />
        </button>
      </div>
    </div>
    <div v-if="!recording" class="chat-composer-tools">
      <div v-if="!textOnly || fileAccept || automaticModeAvailable" class="chat-composer-tools__group">
        <button v-if="fileAccept" class="att-btn" type="button" :aria-label="t('chat.addAttachment')" :title="t('chat.addAttachment')" @click="fileInput?.click()">
          <Icon name="action.add" :size="16" />
        </button>
        <SelectPopup v-else-if="!textOnly" :options="addOptions" preferred-placement="top" :aria-label="t('chat.addAttachment')" @update:model-value="addToComposer" @click="loadComposerSkills">
          <template #trigger><Icon name="action.add" :size="16" /></template>
          <template #options="{ select }">
            <div class="chat-model-section">{{ t('chatComposer.context') }}</div>
            <button v-for="option in addOptions" :key="option.value" type="button" class="popup-menu-item chat-composer-option" @click="select(option.value)">
              <Icon :name="option.icon" :size="15" /><span>{{ option.label }}</span>
            </button>
            <div class="chat-model-section chat-composer-section-divider">{{ t('chatComposer.skills') }}</div>
            <button v-for="skill in composerSkills" :key="skill.id" type="button" class="popup-menu-item chat-composer-option" @click="select(`skill:${skill.id}`)">
              <Icon name="resource.skill" :size="15" /><span>{{ skill.name }}</span>
            </button>
            <div v-if="!composerSkills.length" class="chat-model-section" role="status">{{ t(skillLoading ? 'common.status.processing' : skillError ? 'chatComposer.skillsUnavailable' : 'chatComposer.noSkills') }}</div>
          </template>
        </SelectPopup>
        <SelectPopup v-if="automaticModeAvailable" :model-value="approvalValue"
          :options="approvalOptions" popup-class="chat-approval-menu" preferred-placement="top" :aria-label="t('chat.automaticMode')"
          :title="approvalTitle || approvalOptions.find(option => option.value === approvalValue)?.label" :disabled="automaticModeSaving"
          @update:model-value="value => { if (approvalOptions.some(option => option.value === value)) onToggleAutomaticMode(value as ApprovalChoice) }">
          <template #trigger="{ label }">
            <Icon :name="approvalOptions.find(option => option.value === approvalValue)?.icon ?? 'admin.shield'" :size="15" />
            <span v-if="expanded" class="chat-composer-label chat-composer-approval-label">{{ label }}</span>
            <span v-if="approvalTemporary" class="chat-composer-label">{{ t('chat.approvalShort') }}</span>
          </template>
          <template #options="{ select }">
            <button v-for="option in approvalOptions" :key="option.value" type="button" class="popup-menu-item chat-composer-option"
              :class="{ active: option.value === approvalValue }" @click="select(option.value)">
              <Icon :name="option.icon" :size="15" />
              <span>{{ option.label }}</span>
            </button>
          </template>
        </SelectPopup>
      </div>
      <div class="chat-composer-tools__group chat-composer-tools__end">
        <slot name="models" />
        <ChatModelPicker v-if="catalogModels.length" ref="modelPopup" v-model="modelChoice"
          :groups="modelGroups" :disabled="!modelsLoaded || selectingModel" :efforts="efforts"
          :effort-key="modelKey + ':' + modelChoice" v-model:effort-index="visibleEffort"
          :persistent="canPersist ? persistentDraft : undefined" @toggle-persistent="persistentDraft = !persistentDraft"
          @reselect-effort="persistentDraft = false">
          <template #trigger="{ label }">
            <span class="chat-composer-label" :title="selectedModelLabel(label)">{{ expanded ? selectedModelLabel(label) : compactModelLabel || label }}</span>
          </template>
        </ChatModelPicker>
        <button v-if="voiceInputAvailable" class="att-btn" type="button" @click="onStartRecord"
          :disabled="voicePending || attUploading" :aria-busy="voicePending"
          :title="voicePending ? t('common.status.processing') : voiceInputTitle || t('chat.voiceInput')" :aria-label="t('chat.voiceInput')">
          <Icon v-if="voicePending" class="voice-loading" name="status.loading" :size="16" />
          <svg v-else width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="1.5" width="4" height="8" rx="2"/><path d="M3.5 7a4.5 4.5 0 0 0 9 0M8 11.5V14M5.5 14h5"/></svg>
        </button>
        <button v-if="streaming || canStopRun" type="button" class="send-btn" :class="{ 'exp-send-btn': expanded }"
          :title="t('chatUi.interruptRun')" :aria-label="t('chatUi.interruptRun')"
          @click="onStopStreaming()">
          <Icon name="action.stop-fill" :size="expanded ? 14 : 13" />
        </button>
        <button v-if="!(streaming || canStopRun) || (hasDraft && !sendDisabled)" type="button" class="send-btn" :class="{ 'exp-send-btn': expanded }"
          :disabled="sendDisabled" @click="sendOrChooseModel()">
          <Icon name="action.next" :size="expanded ? 14 : 13" />
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import ChatModelPicker, { type ModelOption } from './ChatModelPicker.vue'
import { useChatReasoning } from './useChatReasoning'
import ContextMenu from '@/components/common/overlays/ContextMenu.vue'
import type { SelectionSnapshot } from '../../selection/selectionDraft'
import { computed, inject, useSlots, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Node } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'
import { modelDisplayOptions } from '@/utils/modelProviders'
import { chatCommandCatalogKey, chatModelCatalogKey } from '../messages/chatPresentationAccess'
import { userSkillsApi, type UserSkillItem } from '@/services/api'
import { skillAccessKey } from '@/services/resourceAccess'
import { attachmentName } from '../messages/messageDisplay'
import Icon from '@/components/common/icons/Icon.vue'
import ReferenceSuggestMenu from '@/components/common/content/ReferenceSuggestMenu.vue'
import { useReferenceSuggest } from '@/composables/mind/useReferenceSuggest'
import { isMindFileReference } from '@/composables/mind/fileReference'
import { loadChatCommands, type ChatCommandOption } from './chatCommands'
import { mindExtensions, type MindDocNode } from '@/composables/mind/useMindEditor'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'
import { chatTextFromDoc, isChatMessageQuoteLabel } from '../messages/cards/chatDocText'
import { parseChatClipboardText, pastePlainTextClipboard } from './chatPaste'
import { useRuntimeAction } from '@/interaction/runtime/vue'
import { useFilesCacheStore } from '@/stores/filesCache'
import { useProjectStore } from '@/stores/projects'
import { animateSourceReturn, useRuntimeReferenceResolver } from './chatRuntimeReference'
/**
 * 输入框、附件行和录音条：只负责输入交互和展示，不拥有附件/录音状态本身
 * （那是 useChatAttachments，由 GuguChat.vue 单次实例化后把结果和回调传进来）。
 *
 * 编辑器根节点是本组件内部的 DOM——父组件仍通过 expose 调用 focus/测高/重置高度，
 * 不重新拿一份引用，也不让 textarea 与视觉高亮层各自维护一套光标坐标。
 */
import { useChatInputHistory } from './useChatInputHistory'
import { CHAT_REF_SURFACE_ID, type ChatMessage, findClickedChatReference, type ChatFile, type ChatReference } from '../chatTypes'

const recordWaveBars = computed(() =>
  props.recordLevels?.length ? props.recordLevels : Array(28).fill(0),
)

const { t } = useI18n()

const props = defineProps<{
  previewOnly?: boolean
  queueDraftLoading?: boolean
  textOnly?: boolean
  suggestObjects?: Parameters<typeof useReferenceSuggest>[3]
  commandOptions?: ChatCommandOption[]
  runCommand?: (command: string) => boolean
  fileAccept?: string
  sendDisabled?: boolean
  modelValue: string
  sessionId?: number | null
  references: ChatReference[]
  standaloneReferences?: boolean
  pendingAtt: ChatFile[]
  onOpenFile?: (file: ChatFile) => void
  attUploading: boolean
  recording: boolean
  voiceInputAvailable: boolean
  voicePending?: boolean
  voiceInputTitle?: string
  recordSecs: number
  recordLevels?: number[]
  expanded: boolean
  ownerZ: number
  streaming: boolean
  canStopRun?: boolean
  automaticModeEnabled: boolean
  automaticModeAvailable: boolean
  automaticModeSaving: boolean
  approvalTitle?: string
  approvalTemporary?: boolean
  onToggleAutomaticMode(mode: ApprovalChoice): void
  /** 外部智能体按驱动声明传入当前档位与可用档位；缺省时保持确认/自动两档。 */
  approvalMode?: ApprovalChoice
  approvalModes?: readonly ApprovalChoice[]
  vw: number
  onRemoveAtt: (a: ChatFile) => void
  onStartRecord: () => void
  onCancelRecord: () => void
  onStopRecord: () => void
  onFilePicked: (e: Event) => void
  onPaste: (e: ClipboardEvent) => void
  onReferenceClick: (reference: ChatReference) => void
  messages?: ChatMessage[]
  onSend: (steer?: boolean) => void
  onStopStreaming: () => void
}>()

const emit = defineEmits<{ 'update:modelValue': [value: string]; 'update:references': [value: ChatReference[]] }>()
const failedThumbs = ref(new Set<string>())
const hasDraft = computed(() => Boolean(props.modelValue.trim() || props.pendingAtt.length || (props.standaloneReferences && props.references.length)))
const commandMenuVisible = ref(false)
const commandIndex = ref(0)
const readChatCommands = inject(chatCommandCatalogKey, loadChatCommands)
const chatCommands = ref<ChatCommandOption[]>([])
const inputRowEl = ref<HTMLElement | null>(null)

// ── 拖文件卡进聊天 = @ 引用（Runtime 投放目标挂在 GuguChatWindow 的窗口根上）──
// 这里只消费 Runtime 的 move action：解析 objectIds 还原文件/文件夹引用，插入
// mindRef chip——references 数组是文档派生物，自动带上且天然去重。
const resolveRuntimeReferences = useRuntimeReferenceResolver()
const filesCache = useFilesCacheStore()
const projectStore = useProjectStore()

function insertReferenceChip(reference: ChatReference) {
  const editor = chatEditor.value
  if (!editor) return
  // 文档里已有同 type+id 的 chip 时不重复插入（referencesFromDoc 本身也会去重）
  if (referencesFromDoc(editor.getJSON() as MindDocNode)
    .some(item => item.type === reference.type && item.id === reference.id && (!item.selection && !reference.selection || item.label === reference.label))) return
  let label: string
  if (reference.selection) {
    label = reference.label
  } else if (reference.type === 'folder') {
    label = reference.label || `Folder ${reference.id}`
  } else if (reference.type === 'project') {
    label = projectStore.projects.find(project => project.id === Number(reference.id))?.name ?? (reference.label || `Project ${reference.id}`)
  } else if (reference.type === 'client' || reference.type === 'event' || reference.type === 'canvas_note') {
    label = reference.label || `${reference.type === 'client' ? '联系人' : reference.type === 'event' ? 'Activity' : 'Canvas note'} ${reference.id}`
  } else {
    label = (typeof reference.id === 'string' ? filesCache.getFile(reference.id)?.displayName : null)
      || reference.label || `File ${reference.id}`
  }
  editor.chain().focus('end')
    .insertContent({ type: 'mindRef', attrs: { refType: reference.type, refId: reference.id, label, selection: reference.selection ?? null } })
    .insertContent(' ')
    .run()
}

async function handleRuntimeReferenceDrop(objectIds: readonly string[]) {
  const references = await resolveRuntimeReferences(objectIds)
  if (!references.length) return
  if (references.some(reference => reference.type === 'project') && !projectStore.projectsLoaded) {
    await projectStore.fetchProjects()
  }
  for (const reference of references) insertReferenceChip(reference)
  // 落地动画结束后源卡片是瞬间显形的；给它补一段「从松手位置缩放淡入回归」的
  // 入场动画，等 Runtime 结束对该对象的视觉接管后播放。
  for (const objectId of objectIds) animateSourceReturn(objectId)
}

useRuntimeAction(async action => {
  if (props.textOnly) return
  if (action.type !== 'move' && action.type !== 'move-group') return
  if (action.toSurfaceId !== CHAT_REF_SURFACE_ID) return
  await handleRuntimeReferenceDrop(action.type === 'move-group' ? action.objectIds : [action.objectId])
})

const { items: referenceItems, loading: referenceLoading, partial: referencePartial, active: referenceActive, search: searchReferences, reset: resetReferences, move: moveReferences } = useReferenceSuggest(180, true, item => (item.type !== 'folder' && item.type !== 'file') || isMindFileReference(item.id), props.suggestObjects)
const referencePicker = ref({ open: false, query: '', from: 0, to: 0 })
let lastReferenceQuery: string | null = null

function chatInlineNodes(text: string, references: ChatReference[]): MindDocNode[] {
  if (!text) return []
  const refs = references
    .map(reference => ({ reference, token: `@${reference.label}` }))
    .filter(entry => entry.token.length > 1)
    .sort((left, right) => right.token.length - left.token.length)
  const nodes: MindDocNode[] = []
  let cursor = 0
  while (cursor < text.length) {
    let next = -1
    let nextRef: (typeof refs)[number] | undefined
    for (const entry of refs) {
      const index = text.indexOf(entry.token, cursor)
      if (index >= 0 && (next < 0 || index < next)) { next = index; nextRef = entry }
    }
    if (!nextRef || next < 0) {
      nodes.push({ type: 'text', text: text.slice(cursor) })
      break
    }
    if (next > cursor) nodes.push({ type: 'text', text: text.slice(cursor, next) })
    nodes.push({ type: 'mindRef', attrs: { refType: nextRef.reference.type, refId: nextRef.reference.id, label: nextRef.reference.label, selection: nextRef.reference.selection ?? null } })
    cursor = next + nextRef.token.length
  }
  return nodes
}

function referencesFromDoc(doc: MindDocNode | null | undefined): ChatReference[] {
  const result: ChatReference[] = []
  for (const block of doc?.content ?? []) for (const node of block.content ?? []) {
    if (node.type !== 'mindRef') continue
    const attrs = node.attrs ?? {}
    // mcp 引用的 refId 是 UUID 字符串，Number() 会变 NaN——非纯数字 id 原样保留
    const rawId = attrs.refId
    const id = typeof rawId === 'string' && !/^\d+$/.test(rawId) ? rawId : Number(rawId)
    const reference = { type: attrs.refType as ChatReference['type'], id, label: String(attrs.label ?? ''), ...(attrs.selection ? { selection: attrs.selection as ChatReference['selection'] } : {}) }
    if (reference.label && !result.some(item => item.type === reference.type && item.id === reference.id && (!item.selection && !reference.selection || item.label === reference.label))) result.push(reference)
  }
  return result
}

const MessageQuote = Node.create({
  name: 'messageQuote',
  group: 'block',
  atom: true,
  addAttributes: () => ({ label: { default: '' }, excerpt: { default: '' } }),
  renderHTML: ({ node }) => [
    'blockquote', { contenteditable: 'false' },
    ['p', {}, String(node.attrs.label)],
    ['p', {}, String(node.attrs.excerpt)],
  ],
})

const ChatCommand = Node.create({
  name: 'chatCommand',
  group: 'inline',
  inline: true,
  atom: true,
  marks: '',
  addAttributes: () => ({ command: { default: '' } }),
  renderHTML: ({ node }) => ['code', { class: 'chat-command-chip', contenteditable: 'false' }, String(node.attrs.command).slice(1)],
  renderText: ({ node }) => String(node.attrs.command) + ' ',
})

function quoteParagraph(text: string): MindDocNode {
  return { type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }
}

function chatDoc(text: string, references: ChatReference[]): MindDocNode {
  const content: MindDocNode[] = []
  let quote: MindDocNode | undefined
  for (const line of text.split('\n')) {
    if (line.startsWith('> ')) {
      if (!quote) {
        quote = { type: 'blockquote', content: [] }
        content.push(quote)
      }
      quote.content!.push(quoteParagraph(line.slice(2)))
    } else {
      quote = undefined
      content.push({ type: 'paragraph', content: chatInlineNodes(line, references) })
    }
  }
  return { type: 'doc', content: content.map(block => {
    if (block.type !== 'blockquote') return block
    const [label, ...lines] = (block.content ?? []).map(paragraph => paragraph.content?.[0]?.text ?? '')
    return label && isChatMessageQuoteLabel(label) && lines.length
      ? { type: 'messageQuote', attrs: { label, excerpt: lines.join('\n') } }
      : block
  }) }
}

function insertMessageQuote(text: string, ownMessage: boolean, author?: 'codex' | 'antigravity' | 'dsh' | 'minimax' | 'workbuddy' | 'gugu') {
  const editor = chatEditor.value
  if (!editor || props.previewOnly || props.recording || !text.trim()) return
  const characters = Array.from(text.trim())
  const excerpt = characters.slice(0, 1500).join('') + (characters.length > 1500 ? '…' : '')
  const label = ownMessage ? 'chatUi.quotedSelf'
    : author === 'codex' ? 'chatUi.quotedCodex'
    : author === 'workbuddy' ? 'chatUi.quotedWorkBuddy'
    : author === 'dsh' ? 'chatUi.quotedDsh'
    : author === 'minimax' ? 'chatUi.quotedMiniMax'
    : author === 'antigravity' ? 'chatUi.quotedAntigravity'
    : 'chatUi.quotedGugu'
  const quote = {
    type: 'messageQuote',
    attrs: { label: t(label), excerpt },
  }
  const { doc } = editor.state
  const appendAt = doc.lastChild?.type.name === 'paragraph' && !doc.lastChild.content.size
    ? doc.content.size - doc.lastChild.nodeSize : doc.content.size
  editor.chain().insertContentAt({ from: appendAt, to: doc.content.size }, [quote, { type: 'paragraph' }])
    .focus('end').run()
}

function commandsForValue(value: string) {
  const match = value.match(/^\/([^\s]*)$/)
  if (!match) return []
  const query = match[1].toLowerCase()
  return (props.commandOptions ?? chatCommands.value).filter(item => item.command.slice(1).toLowerCase().startsWith(query))
}
const filteredCommands = computed(() => commandsForValue(props.modelValue))

function updateCommandMenu(value: string) {
  const matches = commandsForValue(value)
  commandMenuVisible.value = matches.length > 0
  if (commandIndex.value >= matches.length) commandIndex.value = 0
}

function syncEditorState() {
  inputHistory.reset()
  const editor = chatEditor.value
  if (!editor) return
  const doc = editor.getJSON() as MindDocNode
  const text = chatTextFromDoc(doc)
  commandIndex.value = 0
  if (doc.content?.[0]?.content?.[0]?.type === 'chatCommand') commandMenuVisible.value = false
  else updateCommandMenu(text)
  emit('update:modelValue', text)
  emit('update:references', referencesFromDoc(doc))
  syncReferencePicker(editor)
}

function findReferenceTrigger(editor: any) {
  const { empty, from, $from } = editor.state.selection
  if (!empty || !$from.parent.isTextblock) return null
  const offset = $from.parentOffset
  const before = $from.parent.textBetween(Math.max(0, offset - 120), offset, '\n', '\uFFFC')
  const match = /(?:^|\s)@([^\s@\uFFFC]*)$/u.exec(before)
  if (!match) return null
  // 移动光标只改变插入点，联想和替换始终使用同一段完整的引用词。
  const after = $from.parent.textBetween(offset, Math.min(offset + 120, $from.parent.content.size), '\n', '\uFFFC')
  const tail = /^[^\s@\uFFFC]*/u.exec(after)?.[0] ?? ''
  return { query: match[1] + tail, from: from - match[1].length - 1, to: from + tail.length }
}

function syncReferencePicker(editor: any) {
  if (props.textOnly && !props.suggestObjects) return
  const trigger = findReferenceTrigger(editor)
  if (!trigger) {
    referencePicker.value.open = false
    lastReferenceQuery = null
    resetReferences()
    return
  }
  referencePicker.value = {
    ...referencePicker.value,
    ...trigger,
    open: true,
  }
  if (lastReferenceQuery !== trigger.query) {
    lastReferenceQuery = trigger.query
    searchReferences(trigger.query)
  }
}

function chooseReference(item: ChatReference) {
  const editor = chatEditor.value
  if (!editor) return
  const { from, to } = referencePicker.value
  editor.chain().focus().deleteRange({ from, to })
    .insertContent({ type: 'mindRef', attrs: { refType: item.type, refId: item.id, label: item.label } })
    .insertContent(' ')
    .run()
  referencePicker.value.open = false
  lastReferenceQuery = null
  resetReferences()
}

function openModelCommand() {
  if (!modelsLoaded.value || selectingModel.value || !modelPopup.value) {
    showAppError(t('chatUi.networkError'))
    return
  }
  chatEditor.value?.commands.clearContent()
  modelPopup.value.show()
}

const inputHistory = useChatInputHistory(() => props.sessionId, () => props.messages ?? [])

function sendOrChooseModel(steer = false) {
  if (props.sendDisabled) return
  inputHistory.reset()
  if (props.commandOptions && ['/attach', '/reference'].includes(props.modelValue.trim())) {
    const option = props.commandOptions.find(item => item.command === props.modelValue.trim())
    if (option) return chooseCommand(option)
  }
  if (props.runCommand?.(props.modelValue.trim())) {
    chatEditor.value?.commands.clearContent()
    return
  }
  if (modelCatalog && /^\/model$/iu.test(props.modelValue.trim())) openModelCommand()
  else if (steer) props.onSend(true)
  else props.onSend()
}

function chooseCommand(item: ChatCommandOption) {
  commandMenuVisible.value = false
  commandIndex.value = 0
  if (props.commandOptions && item.command === '/attach') {
    chatEditor.value?.commands.clearContent()
    fileInput.value?.click()
    return
  }
  if (props.runCommand?.(item.command)) {
    chatEditor.value?.commands.clearContent()
    return
  }
  if (!props.commandOptions && item.command === '/model') { openModelCommand(); return }
  const editor = chatEditor.value
  if (!editor || editor.isDestroyed) return
  if (item.insert.trim() === item.command) {
    editor.commands.setContent({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'chatCommand', attrs: { command: item.command } }] }],
    })
  } else {
    editor.commands.setContent(chatDoc(item.insert, []))
  }
  requestAnimationFrame(() => {
    const editor = chatEditor.value
    if (!editor || editor.isDestroyed) return
    editor.commands.focus('end')
    if (item.insert === '@') syncReferencePicker(editor)
  })
}

function onKeydown(event: KeyboardEvent) {
  if (referencePicker.value.open && event.key === 'Escape') {
    event.preventDefault()
    referencePicker.value.open = false
    lastReferenceQuery = null
    resetReferences()
    return
  }
  if (referencePicker.value.open && referenceItems.value.length) {
    if (event.key === 'ArrowDown') { event.preventDefault(); moveReferences(1); return }
    if (event.key === 'ArrowUp') { event.preventDefault(); moveReferences(-1); return }
    if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); chooseReference(referenceItems.value[referenceActive.value]); return }
  }
  if (!commandMenuVisible.value || !filteredCommands.value.length) {
    if (event.key === 'Escape') commandMenuVisible.value = false
    return
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    commandIndex.value = (commandIndex.value + 1) % filteredCommands.value.length
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    commandIndex.value = (commandIndex.value - 1 + filteredCommands.value.length) % filteredCommands.value.length
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault()
    const item = filteredCommands.value[commandIndex.value]
    if (item) chooseCommand(item)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    commandMenuVisible.value = false
  }
}

function onOutsidePointerdown(event: PointerEvent) {
  if (!commandMenuVisible.value && !referencePicker.value.open) return
  const target = event.target
  if (target instanceof Element && target.closest('.reference-picker')) {
    return
  }
  if (target instanceof globalThis.Node && inputRowEl.value?.contains(target)) return
  commandMenuVisible.value = false
  referencePicker.value.open = false
  lastReferenceQuery = null
  resetReferences()
}

const selectionPreview = ref<{ anchor: HTMLElement; reference: ChatReference; snapshot: SelectionSnapshot } | null>(null)
watch(() => props.references, references => {
  if (selectionPreview.value && !references.some(item => item.label === selectionPreview.value?.reference.label))
    selectionPreview.value = null
})

function openSelectionSource() {
  const reference = selectionPreview.value?.reference
  selectionPreview.value = null
  if (reference) props.onReferenceClick(reference)
}

function onEditorClick(event: MouseEvent) {
  const reference = findClickedChatReference(event.target, props.references)
  if (!reference) return
  const anchor = event.target instanceof Element ? event.target.closest<HTMLElement>('.mind-ref') : null
  if (reference.selection && anchor) {
    selectionPreview.value = selectionPreview.value?.anchor === anchor ? null : { anchor, reference, snapshot: reference.selection }
  } else props.onReferenceClick(reference)
}

const chatEditor = useEditor({
  extensions: [...mindExtensions(t((props.textOnly && !props.suggestObjects) || props.previewOnly ? 'chat.placeholder' : 'chat.placeholderWithShortcuts')), MessageQuote, ChatCommand],
  content: chatDoc(props.modelValue, props.references),
  // 聊天输入框不做 md 渲染：**加粗**/`代码`/# 标题等保持字面文本发出去，
  // 由消息气泡端 renderChatMd 统一渲染（产品要求：只气泡渲染，输入框不转）。
  // @ 引用走自定义联想选择器（syncReferencePicker），不依赖 tiptap 输入规则；
  // NoteEditor 同配置已验证。粘贴规则一并关掉，外部 md 文本粘贴也保持字面。
  enableInputRules: false,
  enablePasteRules: false,
  editorProps: {
    attributes: { class: 'chat-prosemirror' },
    clipboardTextParser: parseChatClipboardText,
    handleKeyDown: (_view, event) => {
      if (event.isComposing || event.keyCode === 229 || _view.composing) return false
      onKeydown(event)
      if (event.defaultPrevented) return true
      if ((event.key === 'ArrowUp' || event.key === 'ArrowDown')
        && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
        && !referencePicker.value.open && !commandMenuVisible.value && !props.references.length
        && !props.pendingAtt.length && !props.queueDraftLoading && !props.previewOnly) {
        const { selection, doc } = _view.state
        const up = event.key === 'ArrowUp'
        const { $head } = selection
        // 编辑器只判断当前段落的视觉行，先排除文档中间的段落。
        const outer = $head.depth === 1 && (up ? $head.index(0) === 0 : $head.index(0) === doc.childCount - 1)
        const atEdge = up ? selection.from === 1 : selection.to === doc.content.size - 1
        if (selection.empty && outer && (atEdge || _view.endOfTextblock(up ? 'up' : 'down'))) {
          const text = inputHistory.step(up ? -1 : 1, props.modelValue)
          if (text !== undefined) {
            event.preventDefault()
            chatEditor.value?.commands.setContent(chatDoc(text, []), { emitUpdate: false })
            chatEditor.value?.commands.setTextSelection(_view.state.doc.content.size - 1)
            emit('update:modelValue', text)
            return true
          }
        }
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        const { selection, tr } = _view.state
        const { $from } = selection
        const backspace = event.key === 'Backspace'
        const adjacent = backspace ? $from.nodeBefore : $from.nodeAfter
        if (selection.empty && adjacent?.type.name === 'chatCommand') {
          const start = backspace ? $from.pos - adjacent.nodeSize : $from.pos
          event.preventDefault()
          _view.dispatch(tr.delete(start, start + adjacent.nodeSize))
          return true
        }
      }
      if (event.key === 'Backspace' && !event.isComposing) {
        const { selection, doc, tr } = _view.state
        const { $from } = selection
        if (selection.empty && $from.depth === 1 && $from.parentOffset === 0) {
          const end = $from.before()
          const previous = doc.resolve(end).nodeBefore
          if (previous?.type.name === 'messageQuote') {
            event.preventDefault()
            _view.dispatch(tr.delete(end - previous.nodeSize, end))
            return true
          }
        }
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey) {
        event.preventDefault()
        sendOrChooseModel(event.altKey || event.metaKey)
        return true
      }
      return false
    },
    handlePaste: (_view, event) => {
      props.onPaste(event)
      if (event.defaultPrevented) return true
      return pastePlainTextClipboard(event, _view)
    },
  },
  onUpdate: syncEditorState,
})

watch(() => [props.modelValue, props.references] as const, ([text, references]) => {
  const editor = chatEditor.value
  if (!editor) return
  const doc = editor.getJSON() as MindDocNode
  if (chatTextFromDoc(doc) === text && JSON.stringify(referencesFromDoc(doc)) === JSON.stringify(references)) return
  editor.commands.setContent(chatDoc(text, references) as any, { emitUpdate: false })
})

function onInputSelection() {
  if (chatEditor.value?.isFocused) syncReferencePicker(chatEditor.value)
}

watch(() => props.commandOptions, () => {
  if (chatEditor.value?.isFocused) updateCommandMenu(props.modelValue)
})
onMounted(() => {
  if (props.previewOnly || (props.textOnly && !props.suggestObjects && !props.commandOptions)) return
  document.addEventListener('pointerdown', onOutsidePointerdown, true)
  document.addEventListener('selectionchange', onInputSelection)
  if (props.commandOptions) return
  void readChatCommands().then((items) => {
    chatCommands.value = items.filter(item => item.command !== '/model' || !!modelCatalog)
    if (chatEditor.value?.isFocused) updateCommandMenu(props.modelValue)
  }).catch(() => {
    // 命令注册表不可用时不展示过期的本地列表，避免把不存在的命令提示给用户。
    chatCommands.value = []
  })
})
onUnmounted(() => {
  document.removeEventListener('pointerdown', onOutsidePointerdown, true)
  document.removeEventListener('selectionchange', onInputSelection)
})

const fileInput = ref<HTMLInputElement | null>(null)

const addOptions = computed(() => [
  { value: 'upload', label: t('chat.addAttachment'), icon: 'action.upload' as const },
  { value: 'reference', label: t('chatComposer.reference'), icon: 'action.at' as const },
])
const composerSkills = ref<Array<Pick<UserSkillItem, 'id' | 'name'>>>([])
const composerSkillsApi = inject(skillAccessKey, null)?.api ?? userSkillsApi
const skillLoading = ref(false)
const skillError = ref(false)
async function loadComposerSkills() {
  if (skillLoading.value) return
  skillLoading.value = true
  skillError.value = false
  try {
    const { skills } = await composerSkillsApi.list()
    composerSkills.value = skills.filter(skill => skill.enabled).map(({ id, name }) => ({ id, name }))
  } catch {
    composerSkills.value = []
    skillError.value = true
  } finally {
    skillLoading.value = false
  }
}
function addToComposer(value: string) {
  if (value === 'upload') fileInput.value?.click()
  else if (value === 'reference') chatEditor.value?.chain().focus('end').insertContent('@').run()
  else if (value.startsWith('skill:')) {
    const skill = composerSkills.value.find(item => item.id === value.slice(6))
    if (skill) insertReferenceChip({ type: 'skill', id: skill.id, label: skill.name })
  }
}

type ApprovalChoice = 'auto' | 'confirm' | 'smart' | 'full'
const approvalCatalog = {
  confirm: { label: 'chatComposer.confirm', icon: 'admin.shield' },
  smart: { label: 'chatComposer.smart', icon: 'admin.shieldStar' },
  full: { label: 'chatComposer.full', icon: 'action.speed-fill' },
  auto: { label: 'chatComposer.auto', icon: 'action.speed-fill' },
} as const
const approvalValue = computed<ApprovalChoice>(() => props.approvalMode ?? (props.automaticModeEnabled ? 'auto' : 'confirm'))
const approvalOptions = computed(() => (props.approvalModes ?? ['confirm', 'auto'] as const).map(value => ({
  value, label: t(approvalCatalog[value].label), icon: approvalCatalog[value].icon,
})))
const modelPopup = ref<InstanceType<typeof ChatModelPicker> | null>(null)
const selectingModel = ref(false)
const modelsLoaded = ref(false)
let pendingModelSelection: Promise<boolean> | undefined
const modelCatalog = useSlots().models ? undefined : inject(chatModelCatalogKey)
const initialCatalog = props.previewOnly ? undefined : modelCatalog?.snapshot?.(props.sessionId)
const catalogItems = ref<NonNullable<typeof initialCatalog>['items']>(initialCatalog?.items ?? [])
const catalogModels = computed(() => modelDisplayOptions(catalogItems.value, key => t(key), modelCatalog?.modelSource).map((option, index) => ({
  ...option, free: catalogItems.value[index]?.free, reasoningEfforts: catalogItems.value[index]?.reasoningEfforts,
  persistentReasoning: catalogItems.value[index]?.persistentReasoning,
})))
const catalogDefaultId = ref(initialCatalog?.defaultId === 'platform' ? '' : initialCatalog?.defaultId ?? '')
const modelGroups = computed(() => {
  const server: ModelOption[] = []
  const host: ModelOption[] = []
  const account: ModelOption[] = []
  const cloud: typeof server = []
  const custom = new Map<string, typeof server>()
  const hasWebHost = catalogModels.value.some(model => model.value.startsWith('web_'))
  for (const model of catalogModels.value) {
    const source = modelCatalog?.modelSource?.(model.value)
    if (source === 'cloud') {
      cloud.push(model)
    } else if (source === 'host') {
      host.push(model)
    } else if (source === 'account') {
      account.push(model)
    } else if (source === 'server') {
      server.push(model)
    } else {
      const title = hasWebHost ? t('chatComposer.deviceModels') : model.providerLabel || t('chatComposer.customModels')
      const options = custom.get(title) ?? []
      options.push(model)
      custom.set(title, options)
    }
  }
  return [
    { key: 'cloud', title: t('chatComposer.cloudModels'), options: cloud },
    { key: 'host', title: t('chatComposer.hostModels'), options: host },
    { key: 'account', title: t('chatComposer.accountModels'), options: account },
    { key: 'server', title: t('chatComposer.serverModels'), options: server },
    ...Array.from(custom, ([title, options]) => ({ key: 'custom:' + title, title, options })),
  ].filter(group => group.options.length)
})
const modelOptions = computed(() => modelGroups.value.flatMap(group => group.options))
const compactModelLabel = computed(() => {
  const option = modelOptions.value.find(item => item.value === catalogDefaultId.value)
  return option?.ordinal ? (option.name ?? option.label) + ' · ' + option.ordinal : option?.name
})
function selectedModelLabel(label: string) {
  const source = modelCatalog?.modelSource?.(catalogDefaultId.value)
  if (source === 'server' || source === 'host' || source === 'account') return label + ' · ' + t('chatComposer.' + source + 'Models')
  return source === 'cloud'
    ? t('chatComposer.cloudModelLabel', { model: label })
    : label
}
const modelAccount = computed(() => {
  const key = modelCatalog?.selectionKey
  return typeof key === 'function' ? key() : key
})
const modelKey = computed(() => modelAccount.value
  ? JSON.stringify([modelAccount.value, props.sessionId ?? null]) : null)

const modelChoice = computed({
  get: () => catalogDefaultId.value,
  set: value => {
    const key = modelKey.value
    if (!key || !modelCatalog || !modelsLoaded.value || selectingModel.value || value === catalogDefaultId.value) return
    const sessionId = props.sessionId
    if (sessionId == null) {
      modelLoadRevision++
      draftModelId.value = value || 'platform'
      catalogDefaultId.value = value
      return
    }
    selectingModel.value = true
    modelLoadRevision++
    pendingModelSelection = (async () => {
      try {
        if(modelCatalog.settings&&value&&settingsVersion!==undefined){
          await writes
          if(key!==modelKey.value)return false
          const result=await modelCatalog.settings(sessionId,{modelId:value,version:settingsVersion})
          settingsVersion=result.version
          announceSettings(sessionId)
        }else await modelCatalog.select(sessionId, value || null)
        if (key === modelKey.value) catalogDefaultId.value = value
        return true
      } catch (error) {
        showAppError(errorMessage(error, t('chatUi.networkError')))
        return false
      } finally {
        selectingModel.value = false
        pendingModelSelection = undefined
        void refreshModels()
      }
    })()
  },
})
let settingsVersion:number|undefined
let writes=Promise.resolve()
const changes=typeof BroadcastChannel==='function'&&!props.previewOnly&&modelCatalog?.settings?new BroadcastChannel('gugu-session-settings'):undefined
function announceSettings(id:number){
  changes?.postMessage({account:modelAccount.value,id})
}
if(changes)changes.onmessage=({data})=>{
  if(data?.account===modelAccount.value&&data.id===props.sessionId)void refreshModels()
}
function saveEffort(id:number,modelId:string,effort:string,importOnly=false){
  const owner=modelAccount.value
  writes=writes.then(async()=>{
    if(!modelCatalog?.settings||owner!==modelAccount.value)return
    const version=importOnly?0:id===props.sessionId&&settingsVersion!==undefined?settingsVersion:(await modelCatalog.settings(id)).version
    if(owner!==modelAccount.value)return
    const result=await modelCatalog.settings(id,{modelId,effort,version,importOnly})
    if(owner!==modelAccount.value)return
    if(id===props.sessionId)settingsVersion=result.version
    announceSettings(id)
    if(importOnly&&result.version>0)void refreshModels()
  }).catch(error=>{
    if(owner!==modelAccount.value)return
    showAppError(errorMessage(error,t('chatUi.networkError')))
    if(!importOnly)void refreshModels()
  })
}
const { options: efforts, index: effortIndex, effortFor, captureDraft,hydrate } = useChatReasoning(
  () => modelAccount.value, () => props.sessionId,
  () => catalogModels.value.find(item => item.value === modelChoice.value), key => t(key),modelCatalog?.settings?saveEffort:undefined,
)
const persistentDraft = ref(false)
const canPersist = computed(() => /^\/goal(?:\s|$)/iu.test(props.modelValue.trim())
  && !/^\/goal\s+(?:--|status|pause|resume|cancel|stop|状态|暂停|继续|恢复|取消)(?:\s|$)/iu.test(props.modelValue.trim())
  && catalogModels.value.some(item => item.value === modelChoice.value && item.persistentReasoning))
watch([modelKey, modelChoice, canPersist], () => { persistentDraft.value = false }, { flush: 'sync' })
const visibleEffort = computed({
  get: () => effortIndex.value,
  set: (index: number) => {
    persistentDraft.value = false
    effortIndex.value = index
  },
})
const draftModelId = ref<string>()
let modelLoadRevision = 0
async function refreshModels() {
  const key = modelKey.value
  if (!modelCatalog || !key || selectingModel.value || props.previewOnly) return
  const revision = ++modelLoadRevision
  try {
    const sessionId = props.sessionId
    const [result, stored] = await Promise.all([
      modelCatalog.list(),
      sessionId == null ? Promise.resolve(draftModelId.value) : modelCatalog.settings?.(sessionId)??modelCatalog.read(sessionId),
    ])
    const settings=typeof stored==='object'&&stored!==null?stored:undefined
    const storedId=typeof stored==='string'?stored:settings?.modelId
    function applyCatalog(catalog: typeof result) {
      if (revision !== modelLoadRevision || key !== modelKey.value) return false
      catalogDefaultId.value = storedId === 'platform' ? catalog.items.find(item => ['server', 'host'].includes(modelCatalog?.modelSource?.(item.id) ?? ''))?.id ?? '' : storedId ?? catalog.defaultId ?? ''
      catalogItems.value = catalog.items
      modelsLoaded.value = true
      if(settings&&sessionId!=null){
        settingsVersion=settings.version
        const legacy=hydrate(sessionId,settings.preferences,catalogDefaultId.value,settings.version)
        if(legacy&&!catalog.refreshing)saveEffort(sessionId,catalogDefaultId.value,legacy,true)
      }
      return true
    }
    if (applyCatalog(result) && result.refreshing) {
      const updated = await modelCatalog.list(true).catch(() => undefined)
      if (updated) applyCatalog(updated)
    }
  } catch {
    if (revision !== modelLoadRevision || key !== modelKey.value) return
    catalogDefaultId.value = ''
    modelsLoaded.value = false
  }
}
watch([modelAccount, modelKey], ([account], [previousAccount]) => {
  settingsVersion=undefined
  draftModelId.value = undefined
  modelLoadRevision++
  modelsLoaded.value = false
  modelPopup.value?.close()
  // 同一账号切换会话时保留按钮和上次标签，直到当前会话的模型读取完成。
  if (account !== previousAccount) {
    catalogDefaultId.value = ''
    catalogItems.value = []
  }
  void refreshModels()
})
onMounted(() => {
  void refreshModels()
  window.addEventListener('gugu-chat-models-changed', refreshModels)
  window.addEventListener('focus', refreshModels)
})
onUnmounted(() => {
  modelLoadRevision++
  changes?.close()
  window.removeEventListener('gugu-chat-models-changed', refreshModels)
  window.removeEventListener('focus', refreshModels)
})

defineExpose({
  persistentGoal: () => canPersist.value && persistentDraft.value,
  effortFor, captureDraft,
  pendingModelSelection: () => pendingModelSelection,
  draftModelId: () => draftModelId.value,
  saveDraftModel: (sessionId: number, id: string) => modelCatalog?.select(sessionId, id === 'platform' ? null : id),
  focus: () => chatEditor.value?.commands.focus(),
  focusEnd: () => chatEditor.value?.commands.focus('end'),
  handleRuntimeReferenceDrop,
  insertReferenceChip,
  insertMessageQuote,
})
</script>

<style scoped>
.selection-reference-preview { width: min(420px, calc(100vw - 32px)); padding: var(--space-sm); color: var(--content-primary); }
.selection-reference-preview > div { overflow-wrap: anywhere; font-size: var(--font-size-sm); }
.selection-reference-preview pre { max-height: min(40vh, 240px); overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; margin: var(--space-xs) 0 0; }

.chat-preview-status { padding: var(--space-xs) var(--space-md); color: var(--content-secondary); font-size: var(--font-size-sm); }
.chat-input-row[inert] { opacity: .6; }
.chat-att-row { display: flex; flex-wrap: wrap; gap: var(--space-xs); }
.chat-att-chip {
  display: flex; align-items: center; gap: var(--space-xs); max-width: min(220px, 100%);
  padding: var(--space-xs); border-radius: var(--radius-sm); font-size: var(--font-size-sm);
  color: var(--content-primary); border: 1px solid var(--gugu-chat-header-border);
  transition: border-color 160ms ease;
}
.chat-att-open, .chat-att-x {
  display: inline-flex; align-items: center; gap: var(--space-xs);
  border: none; border-radius: var(--radius-sm); color: inherit; background: transparent;
  font: inherit; cursor: pointer;
}
.chat-att-open { min-width: 0; padding: 2px var(--space-xs); }
.chat-att-open svg { flex: none; }
.chat-att-thumb {
  width: 36px; height: 28px; flex: none; overflow: hidden; border-radius: 7px;
  border: 1px solid var(--gugu-chat-header-border); box-sizing: border-box;
}
.chat-att-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.chat-att-name { min-width: 0; line-height: 1.5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chat-att-x { flex: none; justify-content: center; width: 24px; height: 24px; padding: 0; color: var(--content-secondary);
  transition: background-color 160ms ease, color 160ms ease;
}
@media (prefers-reduced-motion: reduce) {
  .chat-att-chip, .chat-att-x { transition: none; }
}
.chat-att-chip:has(.chat-att-open:hover) {
  border-color: var(--border-hover, var(--border-focus));
}
.chat-att-x:hover {
  color: var(--content-primary);
  background: color-mix(in srgb, var(--content-primary) 8%, transparent);
}
.chat-att-chip.att-up {
  min-height: 34px;
  padding: var(--space-xs) var(--space-sm);
  color: var(--content-secondary);
  border-style: dashed;
  background: color-mix(in srgb, var(--surface-soft, var(--control-bg)) 50%, transparent);
  box-sizing: border-box;
}
.chat-att-spinner { flex: none; }
:global(.select-popup-host.chat-approval-menu) {
  min-width: 0;
  width: max-content;
  max-width: calc(100vw - 12px);
}
@container (max-width: 320px) {
  .chat-composer-tools :deep(.chat-composer-approval-label) { display: none; }
}
.chat-composer-section-divider { margin-top: var(--space-xs); border-top: 1px solid var(--panel-divider); }
.chat-input-row.has-command-menu { z-index: calc(var(--scrollbar-overlay-z-index, 6) + 1); }
.chat-command-menu {
  position: absolute;
  inset-inline-start: 13px;
  bottom: calc(100% + 4px);
  z-index: 5;
  width: min(290px, calc(100% - 16px));
  max-height: min(280px, calc(100vh - 120px));
  overflow-y: auto;
  padding: 5px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--popup-surface-bg);
  box-shadow: var(--elevation-popup);
  backdrop-filter: var(--popup-surface-blur);
  -webkit-backdrop-filter: var(--popup-surface-blur);
}
.chat-command-pop-enter-active,
.chat-command-pop-leave-active {
  transition: opacity var(--motion-hover-control) var(--motion-ease-standard),
              transform var(--motion-hover-control) var(--motion-ease-standard);
  transform-origin: left bottom;
}
.chat-command-pop-enter-from,
.chat-command-pop-leave-to {
  opacity: 0;
  transform: translateY(6px) scale(.97);
}
/* 命令菜单有圆角，原生滑块轨道必须避开上下边缘，避免伸出弹窗轮廓。 */
.chat-command-menu::-webkit-scrollbar {
  width: calc(var(--scrollbar-size-default) + 2px);
}
.chat-command-menu::-webkit-scrollbar-track {
  margin-block: var(--scrollbar-safe-inset);
}
.chat-command-item {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  width: 100%;
  padding: 6px var(--space-sm);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--content-primary);
  text-align: left;
  cursor: pointer;
}
.chat-command-item + .chat-command-item { margin-block-start: var(--option-gap); }
.chat-command-item:is(.active, :focus-visible) { background: var(--surface-soft); }
.chat-command-item code { flex: 0 0 70px; color: var(--selection-fg); font: var(--font-size-xs) var(--font-family-mono); }
.chat-command-copy { display: flex; min-width: 0; flex-direction: column; gap: var(--space-xs); }
.chat-command-copy strong { font-size: var(--font-size-sm); font-weight: var(--font-weight-semibold); }
.chat-command-copy small { overflow: hidden; color: var(--content-secondary); font-size: var(--font-size-xs); text-overflow: ellipsis; white-space: nowrap; }
/* 录音条：录音时替换输入框与底部工具栏 */
@media (prefers-reduced-motion: no-preference) {
  .voice-loading, .chat-att-spinner { animation: voice-spin .8s linear infinite; }
}
@keyframes voice-spin { to { transform: rotate(360deg); } }
.rec-bar {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  min-width: 0;
  min-height: 44px;
  padding: 6px var(--space-sm) 6px var(--space-md);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--surface-soft, var(--control-bg)) 72%, transparent);
}
.rec-indicator {
  display: inline-flex;
  align-items: center;
  gap: var(--space-sm);
  flex: none;
}
.rec-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.rec-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--status-danger);
  animation: rec-pulse 1.4s ease-in-out infinite;
}
@keyframes rec-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.88); }
}
.rec-time {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  font-variant-numeric: tabular-nums;
  color: var(--content-primary);
  min-width: 38px;
}
.rec-wave {
  flex: 1;
  min-width: 0;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-xs);
  padding-inline: 4px;
  overflow: hidden;
}
.rec-wave-bar {
  flex: 0 1 3px;
  min-width: 2px;
  min-height: 3px;
  max-height: 22px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--content-tertiary) 55%, transparent);
  transition: height 60ms ease-out, background-color 120ms ease;
}
.rec-wave-bar.is-active {
  background: var(--action-primary);
}
@media (prefers-reduced-motion: reduce) {
  .rec-dot { animation: none; }
  .rec-wave-bar { transition: none; }
}
.rec-actions {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  flex: none;
}
.rec-cancel {
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--content-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex: none;
  transition: background-color 0.15s, color 0.15s;
}
.rec-cancel:hover {
  background: var(--status-danger-bg);
  color: var(--status-danger);
}
.rec-cancel:focus-visible {
  outline: 2px solid var(--action-primary);
  outline-offset: 1px;
}
.chat-input-editor :deep(.ProseMirror) {
  /* 随当前宽度自然换行，窗口过渡结束时无需重新测高。 */
  min-height: 40px; max-height: 120px; overflow-x: hidden; overflow-y: auto; outline: none;
  padding: 4px 0; color: var(--text-primary); font: var(--font-size-md)/1.5 var(--font-sans);
  font-weight: var(--font-weight-regular);
  white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word;
}
.chat-input-editor :deep(.ProseMirror p) { margin: 0; }
.chat-input-editor :deep(.ProseMirror blockquote) {
  margin: var(--space-xs) 0;
  padding: var(--space-xs) var(--space-sm);
  border-inline-start: 2px solid var(--action-primary);
  border-radius: var(--space-xs);
  background: var(--gugu-chat-quoted-chip-bg);
  color: var(--content-secondary);
  overflow-wrap: anywhere;
}
.chat-input-editor :deep(.ProseMirror blockquote > p:first-child) {
  font-weight: var(--font-weight-semibold);
  color: var(--content-primary);
}
.chat-input-editor :deep(.ProseMirror p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder);
  float: left;
  height: 0;
  color: var(--theme-content-tertiary);
  pointer-events: none;
}
.chat-input-editor :deep(.ProseMirror :is(.mind-ref, .chat-command-chip)) {
  display: inline-flex; align-items: center; gap: var(--space-xs); vertical-align: middle;
  margin: 0 2px; padding: 0 5px; border: 1px solid var(--action-outline);
  border-radius: 5px; color: var(--content-primary); background: var(--action-soft);
  /* 编辑器行高 14px×1.5=21px。chip 用 middle 对齐且与行框等高时，上下各溢出
     1px 会把行盒撑到 23px（autogrow 量到 scrollHeight 变大 → 输入行变高）。
     20px + 上下 -2px 负 margin 把行盒贡献收回行框内：行高恒定且视觉居中。 */
  height: 20px; line-height: 18px; font-size: var(--font-size-sm); white-space: nowrap;
  /* 标题过长时在胶囊内省略，并给两侧 margin 和末尾光标留出空间。 */
  max-inline-size: calc(100% - 4px - 1ch);
  /* 上 -3 / 下 -1：净值仍 -2（行盒不变），但把 chip 内容相对 middle 中线上抬 1px，
     与图标/发送按钮的垂直中心对齐（它们都在行中心 +1px 处，见 border-top 偏移）。 */
  margin: -3px 2px -1px 2px;
  /* 原子节点仍由 ProseMirror 整体选中/删除；这里不能用 user-select:all，
     否则光标紧贴引用末尾时，鼠标拖拽会被浏览器锁成“选中胶囊/移动光标”，
     无法继续建立前后文本选区。 */
  user-select: text; cursor: pointer;
}
.chat-input-editor :deep(.ProseMirror .chat-command-chip) { font-family: var(--font-family-mono); }
.chat-input-editor :deep(.ProseMirror .mind-ref-icon) { flex: 0 0 auto; width: 11px; height: 11px; }
.chat-input-editor :deep(.ProseMirror .mind-ref-label) { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.exp-send-btn { width: 28px; height: 28px; border-radius: 8px; }
</style>

<style scoped src="./composer-shell.css"></style>
<style scoped src="../../controls/model-menu.css"></style>

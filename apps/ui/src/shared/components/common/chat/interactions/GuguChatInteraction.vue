<template>
  <div class="interaction-bubble" :class="{ 'confirmation-gate-card': isConfirmationGate, 'is-question-card': isQuestionCard, 'is-choice': isChoice, 'is-multiple-choice': isMultiple, 'is-resolved': resolved, 'has-question-batch': msg.interaction?.questions?.length && !resolved && !expired }">
    <div v-if="!msg.interaction?.emailCompose || !emailLocked" class="interaction-title" :class="{ 'confirmation-gate-title': isConfirmationGate }">
      <span v-if="isQuestionCard" class="interaction-choice-icon"><Icon :name="questionSubmitted ? 'status.success' : 'action.list'" :size="15" /></span>
      <span v-else-if="isConfirmationGate" class="confirmation-gate-icon" aria-hidden="true">
        <Icon name="status.warning" :size="15" />
      </span>
      <span v-if="questionSubmitted && questionSummary.length" class="interaction-resolved" role="status">{{ t('chatUi.submitted') }}</span>
      <span v-else>{{ permission ? t('chatUi.permission.title') : confirmationDetail?.title || msg.interaction?.title || t('chatUi.confirmRequired') }}</span>
    </div>
    <GuguChatQuestionBatch v-if="msg.interaction?.questions?.length && !resolved && !expired"
      :key="msg.interaction.promptId" :questions="msg.interaction.questions" :disabled="submitting"
      :can-cancel="msg.interaction.options.some(option => option.id === '__cancel_questions__' && option.token)"
      @submit="submitQuestionBatch" @cancel="cancelQuestionBatch" />
    <GuguChatEmailCompose v-else-if="msg.interaction?.emailCompose" :key="msg.interaction.promptId"
      :initial="msg.interaction.emailCompose" :email-tool="emailTool" :disabled="emailLocked"
      :submission-error="!submitting && !expired && (!resolved || msg.interaction.submissionRejected) ? msg.interaction.responseText : null"
      @submit="submitEmail" @cancel="cancelEmail" />
    <MarkdownView v-else-if="(isChoice || msg.interaction?.kind === 'question') && msg.interaction?.body"
      class="interaction-body interaction-body-markdown" :text="msg.interaction.body" />
    <div v-else-if="permission" class="interaction-body confirmation-gate-body">
      <div>{{ permission.target }}</div>
      <strong>{{ t('chatUi.permission.' + permission.before) }} → {{ t('chatUi.permission.' + permission.after) }}</strong>
      <div>{{ t('chatUi.permission.' + permission.scope) }} {{ permission.run }}</div>
      <div>{{ t('chatUi.permission.risk') }}</div>
      <details><summary>{{ t('chatUi.permission.details') }}</summary>{{ msg.interaction?.body }}</details>
    </div>
    <div v-else-if="!isChoice && commandBlock" class="interaction-body confirmation-gate-body">
      <div v-if="commandBlock.before">{{ commandBlock.before }}</div>
      <code class="confirmation-gate-command">{{ commandBlock.command }}</code>
      <div v-if="commandBlock.after">{{ commandBlock.after }}</div>
    </div>
    <div v-else-if="!isChoice && confirmationDetail" class="interaction-body confirmation-gate-body">
      <div class="confirmation-gate-target">
        <span class="confirmation-gate-target-icon" aria-hidden="true">
          <Icon :name="confirmationDetail.icon" :size="14" />
        </span>
        <span class="confirmation-gate-target-label">{{ confirmationDetail.target }}</span>
      </div>
      <div v-if="confirmationDetail.meta" class="confirmation-gate-meta">{{ confirmationDetail.meta }}</div>
    </div>
    <div v-else-if="!isChoice" class="interaction-body" :class="{ 'confirmation-gate-body': isConfirmationGate }">{{ msg.interaction?.body }}</div>
    <!-- 空 options 的存量提问（兜底按钮上线前创建的）不渲染空按钮区，避免悬空分隔线 -->
    <div v-if="!confirmationFeedback && !msg.interaction?.emailCompose && displayOptions.length" class="interaction-actions"
         :class="{ 'confirmation-gate-actions': isConfirmationGate && displayOptions.length === 2 }"
         :role="isChoice ? 'group' : undefined" :aria-label="isChoice ? msg.interaction?.title : undefined">
      <ActionButton v-for="option in displayOptions" :key="option.id" class="interaction-option" fit
                    :variant="isChoice || option.id === 'cancel' || option.id === 'deny' ? 'secondary' : 'primary'"
                    :class="{ 'is-selected': optionSelected(option.id), 'is-custom-choice': option.id === CUSTOM_REPLY_OPTION_ID }"
                    :aria-pressed="!isMultiple || option.id === CUSTOM_REPLY_OPTION_ID ? optionSelected(option.id) : undefined"
                    :aria-expanded="option.id === CUSTOM_REPLY_OPTION_ID ? customExpanded : undefined"
                    :role="isMultiple && option.id !== CUSTOM_REPLY_OPTION_ID ? 'checkbox' : undefined"
                    :aria-checked="isMultiple && option.id !== CUSTOM_REPLY_OPTION_ID ? optionSelected(option.id) : undefined"
                    :disabled="resolved || submitting || expired" @click="onOptionClick(option)">
        <template v-if="isChoice">
          <span class="interaction-choice-marker" aria-hidden="true">
            <Icon v-if="optionSelected(option.id)" name="status.success" :size="13" />
            <Icon v-else-if="option.id === CUSTOM_REPLY_OPTION_ID" name="action.edit" :size="13" />
          </span>
          <span class="interaction-choice-label">{{ option.label }}</span>
          <Icon v-if="!resolved && !expired && (!isMultiple || option.id === CUSTOM_REPLY_OPTION_ID)" class="interaction-choice-arrow" name="action.chevron-next" :size="15" />
        </template>
        <template v-else-if="permission && (option.id === 'confirm' || option.id === 'cancel')">{{ t('chatUi.permission.' + option.id + 'Action') }}</template>
        <template v-else>{{ option.label }}</template>
      </ActionButton>
    </div>
    <div v-else-if="confirmationFeedback" class="interaction-actions">
      <div class="interaction-resolved interaction-confirmation-feedback" role="status">{{ confirmationFeedback }}</div>
    </div>
    <form v-if="showAnswerInput && !resolved && !expired"
          class="interaction-answer" @submit.prevent="submitAnswer">
      <textarea
        ref="answerInput"
        v-model="answerText"
        class="form-input control-resizable interaction-answer-input"
        rows="3"
        :aria-label="t('chatUi.interactionAnswerPlaceholder')"
        :placeholder="t('chatUi.interactionAnswerPlaceholder')"
        :disabled="submitting"
        @keydown="onAnswerKeydown"
      />
      <div v-if="!isMultiple" class="interaction-answer-actions">
        <ActionButton type="submit" fit :disabled="submitting || !answerText.trim()">
          {{ t('chatUi.interactionAnswerSubmit') }}
        </ActionButton>
      </div>
    </form>
    <div v-if="isMultiple && !resolved && !expired" class="interaction-choice-footer">
      <span role="status">{{ t('chatUi.multiSelected', { count: draftOptionIds.length }) }}</span>
      <div class="interaction-choice-footer-actions">
        <ActionButton fit variant="secondary" :disabled="submitting" @click="toggleAllChoices">
          {{ t(allChoicesSelected ? 'chatUi.multiClear' : 'chatUi.multiSelectAll') }}
        </ActionButton>
        <ActionButton fit :disabled="submitting || !draftOptionIds.length && !activeCustomAnswer" @click="submitChoices">
          {{ t('chatUi.interactionAnswerSubmit') }}
        </ActionButton>
      </div>
    </div>
    <form v-if="secretFields.length && !resolved" class="interaction-secrets" @submit.prevent="submitSecrets">
      <div v-for="field in secretFields" :key="field.name" class="interaction-secret-field">
        <span>{{ field.label }}</span>
        <input v-model="secretValues[field.name]" type="password" autocomplete="new-password"
               :name="`mcp-secret-${field.name}`" :disabled="submitting || expired"
               :aria-label="field.label" spellcheck="false" required />
      </div>
      <div class="interaction-secret-actions">
        <ActionButton class="interaction-secret-submit" type="submit"
                      :disabled="resolved || submitting || expired || !secretsReady">
          {{ t('chatUi.submitSecretFields') }}
        </ActionButton>
        <ActionButton class="interaction-secret-cancel" type="button"
                      :disabled="resolved || submitting || expired" @click="cancelSecrets">
          {{ t('common.actions.cancel') }}
        </ActionButton>
      </div>
    </form>
    <div v-if="!isMultiple && answerMode === 'composer' && customInputActive && !resolved && !expired" class="interaction-custom-hint">{{ t('chatUi.customReplyHint') }}</div>
    <ol v-if="resolved && questionSummary.length" class="interaction-question-summary">
      <li v-for="entry in questionSummary" :key="entry.id">
        <div class="interaction-question-label">{{ entry.title }}</div>
        <ul class="interaction-question-answers">
          <li v-for="(answer, index) in entry.answers" :key="index">{{ answer }}</li>
        </ul>
      </li>
    </ol>
    <div v-else-if="!confirmationFeedback && !msg.interaction?.emailCompose && resolved && msg.interaction?.responseText && !answerShownByOptions" class="interaction-response">
      {{ msg.interaction.customAnswer || msg.interaction.responseText }}
    </div>
    <div v-if="!confirmationFeedback && submitting" class="interaction-resolved">{{ t(isMultiple ? 'chatUi.multiSubmitting' : 'chatUi.confirmationSubmitting') }}</div>
    <div v-else-if="!confirmationFeedback && expired" class="interaction-resolved">{{ t('chatUi.expired') }}</div>
    <div v-else-if="!confirmationFeedback && resolved && isPausedConfirmation && msg.interaction?.selectedOptionId === 'cancel'" class="interaction-resolved">
      {{ t('chatUi.confirmationDeniedContinue') }}
    </div>
    <div v-else-if="!(questionSubmitted && questionSummary.length) && !confirmationFeedback && resolved && !msg.interaction?.submissionRejected && !(isPausedConfirmation && msg.interaction?.selectedOptionId === 'confirm')" class="interaction-resolved">{{ t('chatUi.submitted') }}</div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
const { t } = useI18n()
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import GuguChatQuestionBatch from './GuguChatQuestionBatch.vue'
import GuguChatEmailCompose from './GuguChatEmailCompose.vue'
import Icon from '@/components/common/icons/Icon.vue'
import type { IconName } from '@/components/common/icons/iconRegistry'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { CUSTOM_REPLY_OPTION_ID, type ChatMessage, type InteractionAnswerMode } from '../chatTypes'

const props = withDefaults(defineProps<{ msg: ChatMessage; answerMode?: InteractionAnswerMode; customReplyLocal?: boolean; emailTool?: { status: ChatMessage['toolStatus']; result: unknown } }>(), {
  answerMode: 'composer',
  customReplyLocal: false,
})
const resolved = ref(Boolean(props.msg.interaction?.resolved))
const submitting = ref(Boolean(props.msg.interaction?.submitting))
const questionSummary = computed(() => {
  const interaction = props.msg.interaction
  const byQuestion = new Map(interaction?.questionAnswers?.map(answer => [answer.question_id, answer]))
  return (interaction?.questions ?? []).flatMap(question => {
    const answer = byQuestion.get(question.id)
    if (!answer) return []
    const answers = typeof answer.text === 'string' ? [answer.text] : (answer.option_ids ?? []).map(id =>
      question.options?.find(option => option.id === id)?.label ?? id)
    return [{ id: question.id, title: question.title, answers }]
  })
})
const initiallyExpired = Boolean(
  props.msg.interaction?.expired
  || (!resolved.value && !submitting.value && !props.msg.interaction?.selectedOptionId
    && props.msg.interaction?.expiresAt
    && new Date(props.msg.interaction.expiresAt).getTime() <= Date.now()),
)
const expired = ref(initiallyExpired)
const emailLocked = computed(() => resolved.value || submitting.value || expired.value)
const isQuestionCard = computed(() => !secretFields.value.length && !props.msg.interaction?.emailCompose &&
  (isChoice.value || props.msg.interaction?.kind === 'question'))
const questionSubmitted = computed(() => isQuestionCard.value && resolved.value && !expired.value &&
  !submitting.value && !props.msg.interaction?.submissionRejected)
const isConfirmationGate = computed(() =>
  !isQuestionCard.value && !props.msg.interaction?.questions?.length && !props.msg.interaction?.emailCompose,
)
// 只排版本机确认服务生成的差异，原始风险说明保留供核对，提交仍使用原卡令牌。
const permission = computed(() => {
  const card = props.msg.interaction
  if (!card?.sessionSetting || card.kind !== 'confirm') return null
  const match = /^会话 (#[0-9]+ → [^\n]+)\n(会话)?权限 (confirm|auto) → (confirm|auto)(?:，从下一次运行持续生效|（(仅排队任务，启动时生效|仅当前任务|持续用于此会话，清除临时覆盖)\s*([^）]*)）)/u.exec(card.body ?? '')
  if (!match) return null
  const scope = match[2] ? 'next' : match[5]?.startsWith('仅排队') ? 'queued' : match[5] === '仅当前任务' ? 'run' : 'session'
  return {target:match[1]?.replace(' · 工作区 ', ' · ').replace('咕咕 #','GUGU #'),before:match[3],after:match[4],scope,run:match[6]}
})
const commandBlock = computed(() => {
  const body = props.msg.interaction?.body
  if (!isConfirmationGate.value || !body) return null
  const match = /^([\s\S]*?)命令[：:]\s*([\s\S]+?)(?:\n(操作说明[：:][\s\S]*))?$/u.exec(body)
  if (!match) return null
  return {
    before: match[1]?.trim() ?? '',
    command: match[2]?.trim() ?? '',
    after: match[3]?.trim() ?? '',
  }
})
const confirmationDetail = computed(() => {
  const card = props.msg.interaction
  if (!isConfirmationGate.value || !card?.body || commandBlock.value || permission.value) return null
  const body = card.body.trim()
  const isGenericTitle = !card.title || card.title === '请确认操作' || card.title === '需要确认'
  const pickIcon = (text: string): IconName => {
    if (/联系人|客户|clientIds?/i.test(text)) return 'communication.customer'
    if (/定时任务|提醒|task_?ids?/i.test(text)) return 'navigation.schedules'
    if (/日历|日程|事件|eventIds?/i.test(text)) return 'navigation.calendar'
    if (/笔记|便签|nodeIds?/i.test(text)) return 'canvas.note'
    if (/画布|关系|canvasIds?|relationIds?/i.test(text)) return 'canvas.graph'
    if (/项目|project_?ids?/i.test(text)) return 'navigation.projects'
    if (/技能|skill/i.test(text)) return 'resource.skill'
    if (/知识|记忆|knowledge/i.test(text)) return 'admin.brain'
    if (/邮件|mail|email/i.test(text)) return 'admin.mail'
    if (/mcp|服务/i.test(text)) return 'resource.mcp'
    if (/文件夹|目录/i.test(text)) return 'file.folder'
    if (/文件|附件|回收项/i.test(text)) return 'file.document'
    if (/会话|智能体|session/i.test(text)) return 'communication.chat'
    if (/命令|终端|shell/i.test(text)) return 'admin.terminal'
    return 'status.warning'
  }
  const formatRawTargets = (raw: string) => raw
    .split(/[；;]/u)
    .map(part => {
      const m = /^(\w+)[：:]\s*(.+)$/u.exec(part.trim())
      if (!m) return part.trim()
      const labels: Record<string, string> = {
        nodeIds: '笔记',
        canvasIds: '画布',
        canvasNoteIds: '画布便签',
        itemIds: '元素',
        relationIds: '关系',
        viewItemIds: '视图',
        project_id: '项目',
        client_id: '联系人',
        task_id: '定时任务',
        event_id: '日程',
      }
      const label = labels[m[1]!]
      if (!label) return part.trim()
      const value = m[2]!.trim()
      return value === '级联内容' ? `${label}（${value}）` : `${label} #${value}`
    })
    .filter(Boolean)
    .join(' · ')
  // 匹配常见的「将删除联系人：xxx，共 1 个，此操作不可恢复」
  const actionMatch = /^将([^：\n:]{2,24})[：:]\s*([^，\n]+)(?:[，,]\s*([\s\S]+))?$/u.exec(body)
  if (actionMatch) {
    const action = actionMatch[1]!.trim()
    const target = actionMatch[2]!.trim()
    const meta = actionMatch[3]?.trim() ?? ''
    if (!target) return null
    return {
      title: isGenericTitle ? `确认${action}` : card.title,
      target,
      meta,
      icon: pickIcon(`${action} ${target}`),
    }
  }
  // 匹配「将删除知识条目「xxx」，保留历史但停止检索」
  const quotedMatch = /^将([^「\n]{2,24})「([^」\n]+)」(?:[，,]\s*([\s\S]+))?$/u.exec(body)
  if (quotedMatch) {
    const action = quotedMatch[1]!.trim()
    const target = quotedMatch[2]!.trim()
    const meta = quotedMatch[3]?.trim() ?? ''
    return {
      title: isGenericTitle ? `确认${action}` : card.title,
      target,
      meta,
      icon: pickIcon(`${action} ${target}`),
    }
  }
  // 匹配「永久删除回收项（不可恢复）：xxx (/trash/...)」或「删除项目：xxx」
  const plainActionMatch = /^((?:永久)?(?:删除|移入回收站|归档|恢复)[^：:\n（(]{1,20})(?:[（(]([^）)\n]+)[）)])?[：:]\s*([^\n]+)$/u.exec(body)
  if (plainActionMatch) {
    const action = plainActionMatch[1]!.trim()
    const hint = plainActionMatch[2]?.trim() ?? ''
    const rest = plainActionMatch[3]!.trim()
    const pathMatch = /^(.+?)\s+\((\/[^)]+)\)$/u.exec(rest)
    const target = pathMatch ? pathMatch[1]!.trim() : rest
    const meta = [hint, pathMatch ? pathMatch[2] : ''].filter(Boolean).join(' · ')
    if (!target) return null
    return {
      title: isGenericTitle ? `确认${action}` : card.title,
      target,
      meta,
      icon: pickIcon(`${action} ${target}`),
    }
  }
  // 匹配「将把 1 个项目（xxx）及其关联文件移入回收站，并停用关联日历提醒」
  const batchProjectMatch = /^将把\s*(\d+)\s*个项目[（(]([^）)\n]+)[）)]([\s\S]*)$/u.exec(body)
  if (batchProjectMatch) {
    const count = batchProjectMatch[1]!
    const target = batchProjectMatch[2]!.trim()
    const tail = batchProjectMatch[3]?.trim().replace(/^[，,]\s*/u, '') ?? ''
    return {
      title: isGenericTitle ? '确认删除项目' : card.title,
      target,
      meta: `共 ${count} 个${tail ? `，${tail}` : ''}`,
      icon: 'navigation.projects' as IconName,
    }
  }
  const fallbackMatch = /^([^。:\n：]{2,24})。目标[：:]\s*(.+)$/u.exec(body)
  if (fallbackMatch) {
    const action = fallbackMatch[1]!.trim()
    const rawTarget = fallbackMatch[2]!.trim()
    if (!rawTarget) return null
    const target = formatRawTargets(rawTarget)
    const fallbackTitle = isGenericTitle
      ? (action !== '执行受保护操作'
          ? `确认${action}`
          : /nodeIds/i.test(rawTarget) ? '确认删除笔记' : card.title)
      : card.title
    return {
      title: fallbackTitle,
      target,
      meta: '',
      icon: pickIcon(`${fallbackTitle} ${rawTarget}`),
    }
  }
  return null
})
let expiryTimer: ReturnType<typeof setTimeout> | undefined
const customInputActive = computed(() => Boolean(props.msg.interaction?.customInputActive))
const isPausedConfirmation = computed(() => Boolean(
  props.msg.interaction?.taskPaused
  || (props.msg.interaction?.kind === 'confirm' && props.msg.interaction?.toolCallId),
))
const secretFields = computed(() => (props.msg.interaction?.secretFields || [])
  .filter(field => field && field.name))
const confirmationFeedback = computed(() => {
  const interaction = props.msg.interaction
  if (interaction?.kind !== 'confirm'
    || interaction.emailCompose || interaction.questions?.length || secretFields.value.length) return ''
  if (expired.value) return t('chatUi.expired')
  if (resolved.value) {
    if (isPausedConfirmation.value && interaction.selectedOptionId === 'cancel')
      return t('chatUi.confirmationDeniedContinue')
    if (permission.value) return t(interaction.selectedOptionId === 'confirm' ? 'chatUi.permission.confirmed' : 'chatUi.permission.handled')
    return interaction.responseText || t('chatUi.submitted')
  }
  return submitting.value ? t('chatUi.confirmationSubmitting') : ''
})
const isChoice = computed(() => {
  const interaction = props.msg.interaction
  return !secretFields.value.length && (interaction?.kind === 'choice' ||
    (interaction?.kind === 'question' && interaction.options.some(option => option.id !== CUSTOM_REPLY_OPTION_ID)))
})
const isMultiple = computed(() => isChoice.value && props.msg.interaction?.selectionMode === 'multiple')
const customExpanded = ref(customInputActive.value)
const showAnswerInput = computed(() => props.msg.interaction?.allowTextInput && !secretFields.value.length &&
  customExpanded.value && (isMultiple.value || props.answerMode === 'inline'))
const displayOptions = computed(() => {
  if (secretFields.value.length || props.msg.interaction?.questions?.length) return []
  const options = (props.msg.interaction?.options ?? []).filter(option => option.id !== CUSTOM_REPLY_OPTION_ID)
  if (resolved.value || expired.value) return options
  const custom = props.msg.interaction?.options.find(option => option.id === CUSTOM_REPLY_OPTION_ID)
  if ((!customInputActive.value || isMultiple.value || props.answerMode === 'inline') &&
    (custom || (customInputActive.value && options.length))) {
    options.push({ id: CUSTOM_REPLY_OPTION_ID, token: custom?.token ?? '', label: t('chatUi.customReply') })
  }
  return options
})
const draftOptionIds = ref<string[]>([])
const answerShownByOptions = computed(() => {
  const interaction = props.msg.interaction
  return isChoice.value && !interaction?.customAnswer && (
    Boolean(interaction?.selectedOptionIds?.length) || displayOptions.value.some(option =>
      option.id === interaction?.selectedOptionId && option.label === interaction?.responseText)
  )
})
const choiceOptions = computed(() => displayOptions.value.filter(option => option.id !== CUSTOM_REPLY_OPTION_ID))
const allChoicesSelected = computed(() => choiceOptions.value.length > 0 && draftOptionIds.value.length === choiceOptions.value.length)

function toggleAllChoices() {
  draftOptionIds.value = allChoicesSelected.value ? [] : choiceOptions.value.map(option => option.id)
}
function optionSelected(id: string) {
  if (id === CUSTOM_REPLY_OPTION_ID && !resolved.value) return customExpanded.value
  if (!isMultiple.value) return props.msg.interaction?.selectedOptionId === id
  return (resolved.value ? props.msg.interaction?.selectedOptionIds : draftOptionIds.value)?.includes(id) ?? false
}

function onOptionClick(option: { id: string; label: string; token: string }) {
  if (resolved.value || submitting.value || expired.value) return
  // 外部智能体等调用方自行处理自定义回复时，行内点击只展开本地输入框，不提交自定义选项。
  if (option.id === CUSTOM_REPLY_OPTION_ID && (isMultiple.value || (props.answerMode === 'inline' && (customInputActive.value || props.customReplyLocal)))) {
    customExpanded.value = !customExpanded.value
    return
  }
  if (!isMultiple.value) {
    selectOption(option)
    return
  }
  draftOptionIds.value = optionSelected(option.id)
    ? draftOptionIds.value.filter(id => id !== option.id)
    : [...draftOptionIds.value, option.id]
}

function submitChoices() {
  const options = choiceOptions.value.filter(option => draftOptionIds.value.includes(option.id))
  const customAnswer = activeCustomAnswer.value
  const first = options[0]
  if (first) {
    selectOption({
      ...first, label: options.map(option => option.label).join('、'), selectedOptionIds: options.map(option => option.id),
      ...(customAnswer ? { customAnswer } : {}),
    })
    return
  }
  if (!customAnswer) return
  const custom = displayOptions.value.find(option => option.id === CUSTOM_REPLY_OPTION_ID)
  if (custom?.token) selectOption({ ...custom, label: customAnswer, customAnswer })
  else if (customInputActive.value) submitText()
}

const secretValues = ref<Record<string, string>>({})
const answerText = ref('')
const activeCustomAnswer = computed(() => customExpanded.value ? answerText.value.trim() : '')
const answerInput = ref<HTMLTextAreaElement | null>(null)
const secretsReady = computed(() => secretFields.value.length > 0
  && secretFields.value.every(field => Boolean(secretValues.value[field.name]?.trim())))
const emit = defineEmits<{
  select: [msg: ChatMessage, option: { id: string; label: string; token: string; selectedOptionIds?: string[]; customAnswer?: string }]
  textSubmit: [msg: ChatMessage, text: string]
  secretSubmit: [msg: ChatMessage, values: Record<string, string>]
  secretCancel: [msg: ChatMessage]
}>()
function submitSecrets() {
  if (!secretsReady.value || resolved.value || submitting.value || expired.value) return
  submitting.value = true
  emit('secretSubmit', props.msg, Object.fromEntries(
    secretFields.value.map(field => [field.name, secretValues.value[field.name] || '']),
  ))
}
function cancelSecrets() {
  if (resolved.value || submitting.value || expired.value) return
  submitting.value = true
  emit('secretCancel', props.msg)
}
function submitEmail(payload: string, action: 'send' | 'draft') {
  const option = props.msg.interaction?.options.find(item => item.id === 'confirm')
  if (option?.token) selectOption({ ...option, label: action === 'draft' ? '已提交保存草稿' : '已提交发送', customAnswer: payload })
}

function cancelEmail() {
  const option = props.msg.interaction?.options.find(item => item.id === 'cancel')
  if (option?.token) selectOption(option)
}

function submitQuestionBatch(answers: string) {
  const option = props.msg.interaction?.options.find(item => item.id === '__submit_questions__')
  if (option?.token) selectOption({ ...option, label: '已提交全部答案', customAnswer: answers })
}

function cancelQuestionBatch() {
  const option = props.msg.interaction?.options.find(item => item.id === '__cancel_questions__')
  if (option?.token) selectOption({ ...option, label: '已取消问答' })
}

function selectOption(option: { id: string; label: string; token: string; selectedOptionIds?: string[]; customAnswer?: string }) {
  if (resolved.value || submitting.value || expired.value) return
  submitting.value = true
  emit('select', props.msg, option)
}
function submitText() {
  const text = answerText.value.trim()
  if (!text || resolved.value || submitting.value || expired.value) return
  submitting.value = true
  emit('textSubmit', props.msg, text)
}
function submitAnswer() {
  if (isMultiple.value) submitChoices()
  else submitText()
}
function onAnswerKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return
  event.preventDefault()
  submitAnswer()
}
function activateOpenQuestion() {
  const interaction = props.msg.interaction
  const options = interaction?.options || []
  if (
    !interaction
    || interaction.kind !== 'question'
    || !interaction.allowTextInput
    || interaction.customInputActive
    || resolved.value
    || expired.value
    || secretFields.value.length
  ) return
  const hasRealOptions = options.some(option => option.id !== CUSTOM_REPLY_OPTION_ID)
  if (!hasRealOptions) interaction.customInputActive = true
}
function markExpired() {
  if (resolved.value || submitting.value) return
  expired.value = true
  resolved.value = true
  if (props.msg.interaction) {
    props.msg.interaction.expired = true
    props.msg.interaction.resolved = true
  }
}
function scheduleExpiry() {
  if (expiryTimer) clearTimeout(expiryTimer)
  const value = props.msg.interaction?.expiresAt
  if (!value || resolved.value || submitting.value) return
  const remaining = new Date(value).getTime() - Date.now()
  if (remaining <= 0) { markExpired(); return }
  expiryTimer = setTimeout(markExpired, remaining)
}
watch(() => props.msg.interaction?.resolved, (value) => {
  resolved.value = Boolean(value)
  scheduleExpiry()
})
watch(() => props.msg.interaction?.expired, value => { expired.value = Boolean(value) })
watch(() => props.msg.interaction?.submitting, (value, previous) => {
  submitting.value = Boolean(value)
  if (previous && !value) secretValues.value = {}
  scheduleExpiry()
})
watch(() => props.msg.interaction?.resolved, (value) => {
  if (value) secretValues.value = {}
})
watch(() => props.msg.interaction?.expiresAt, scheduleExpiry)
watch(customInputActive, active => {
  if (!isMultiple.value && active) customExpanded.value = true
})
watch(showAnswerInput, async active => {
  if (active && !resolved.value && !expired.value) {
    await nextTick()
    answerInput.value?.focus()
  }
})
onMounted(() => {
  scheduleExpiry()
  activateOpenQuestion()
})
onBeforeUnmount(() => { if (expiryTimer) clearTimeout(expiryTimer) })
</script>

<style scoped>
.interaction-bubble { width: 100%; max-width: var(--chat-assistant-bubble-max-width, 88%); min-width: 0; box-sizing: border-box; margin: 0; padding: 14px; border: 1px solid var(--gugu-chat-assistant-border); border-radius: var(--card-radius); background: var(--surface-card-solid); color: var(--content-primary); box-shadow: inset 0 1px 0 var(--highlight-soft), var(--elevation-card); }
.has-question-batch { position: relative; }
.has-question-batch .interaction-title { min-block-size: 32px; padding-inline-end: 40px; }
.interaction-title { color: var(--content-primary); font-size: var(--font-size-md); font-weight: var(--font-weight-medium); line-height: var(--line-height-ui); }
.interaction-body { min-width: 0; max-width: 100%; max-height: 40vh; overflow: auto; margin-top: 5px; color: var(--content-secondary); font-size: var(--font-size-sm); line-height: var(--line-height-body); white-space: pre-wrap; overflow-wrap: anywhere; }
.interaction-actions { display: flex; flex-wrap: wrap; gap: var(--space-xs); min-width: 0; max-width: 100%; margin-top: 13px; padding-top: 11px; border-top: 1px solid var(--content-divider); }
.interaction-actions :deep(.interaction-option) {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  height: auto;
  min-height: var(--control-height-md);
  white-space: normal;
  word-break: normal;
  overflow-wrap: anywhere;
  line-height: var(--line-height-body);
}
.interaction-actions :deep(.interaction-option.is-selected) {
  opacity: 1;
  color: var(--content-on-accent);
  background: var(--action-primary-bg);
  box-shadow: inset 0 0 0 2px var(--border-focus);
}
.interaction-actions :deep(.interaction-option .app-action-button-content) {
  display: block;
  min-width: 0;
  max-width: 100%;
  white-space: normal;
  overflow-wrap: anywhere;
}
.interaction-bubble.is-question-card {
  width: min(100%, var(--confirm-dialog-width, 420px));
  max-width: 100%;
  padding: var(--space-md);
  border-color: var(--border-default);
  box-shadow: none;
}
.is-question-card .interaction-title {
  display: flex; align-items: center; gap: var(--space-sm); overflow-wrap: anywhere;
}
.is-question-card .interaction-title .interaction-resolved {
  margin: 0; color: inherit; font: inherit;
}
.is-question-card .interaction-actions,
.is-question-card .interaction-answer {
  margin-top: var(--space-sm); padding-top: 0; border-top: 0;
}
.interaction-choice-icon {
  display: grid; place-items: center; flex: 0 0 28px; block-size: 28px;
  border-radius: var(--radius-xs); background: var(--action-soft); color: var(--action-primary);
}
.interaction-body-markdown { white-space: normal; }
.interaction-body-markdown :deep(.md-view > :last-child) { margin-block-end: 0; }
.is-question-card .interaction-body,
.interaction-question-label {
  margin-top: var(--space-sm); color: var(--content-secondary); font-size: var(--font-size-sm);
  line-height: var(--line-height-body); overflow-wrap: anywhere;
}
.is-custom-choice[aria-expanded="true"] .interaction-choice-arrow { transform: rotate(90deg); }
.interaction-choice-footer {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-sm);
  margin-top: 11px; padding-top: 10px; border-top: 1px solid var(--content-divider);
  color: var(--content-secondary); font-size: var(--font-size-xs);
}
.interaction-choice-footer-actions { display: flex; flex-wrap: wrap; gap: var(--space-xs); }
.interaction-custom-hint { margin-top: var(--space-sm); color: var(--content-secondary); font-size: var(--font-size-xs); }
.interaction-answer { display:flex; flex-direction:column; gap:var(--space-sm); margin-top:13px; padding-top:11px; border-top:1px solid var(--content-divider); }
.interaction-answer-input { box-sizing:border-box; width:100%; min-height:72px; line-height:var(--line-height-body); }
.interaction-answer-actions { display:flex; justify-content:flex-end; }
.interaction-secrets { display: grid; gap: var(--space-sm); margin-top: 13px; padding-top: 11px; border-top: 1px solid var(--content-divider); }
.interaction-secret-field { display: grid; gap: var(--space-xs); color: var(--content-secondary); font-size: var(--font-size-xs); }
.interaction-secret-field input { width: 100%; box-sizing: border-box; min-height: var(--control-height-md); padding: 7px 9px; border: 1px solid var(--input-border); border-radius: var(--control-radius); background: var(--surface-input); color: var(--content-primary); }
.interaction-secret-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-xs); max-width: 100%; margin-top: 2px; }
.interaction-secret-actions :deep(.app-action-button) { width: 100%; min-width: 0; }
.interaction-question-summary {
  display: grid; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 0; list-style: none;
}
.interaction-question-summary > li + li {
  margin-top: var(--space-sm); border-top: 1px solid var(--content-divider);
}
.interaction-question-answers {
  display: grid; gap: var(--space-xs); list-style: none; padding: 0; margin: var(--space-sm) 0 0;
}
.interaction-question-answers li {
  padding: var(--space-sm) var(--space-md); border-radius: var(--control-radius);
  background: var(--surface-soft); color: var(--content-primary); white-space: pre-wrap; overflow-wrap: anywhere;
}
.interaction-response { margin-top: var(--space-sm); padding: 7px 9px; border-radius: var(--control-radius); background: var(--surface-soft); color: var(--content-secondary); font-size: var(--font-size-sm); white-space: pre-wrap; }
.interaction-resolved { margin-top: var(--space-sm); color: var(--content-tertiary); font-size: var(--font-size-xs); }
.interaction-confirmation-feedback { display: flex; align-items: center; min-height: var(--control-height-md); margin-top: 0; }
/* 已确认后只剩一行结果文字：收起按钮行高度和上下留白，避免卡片底部大片空白。 */
.interaction-bubble.is-resolved:not(.is-question-card) { padding-bottom: 10px; }
.is-resolved:where(:not(.is-question-card)) .interaction-actions { margin-top: var(--space-sm); padding-top: var(--space-sm); }
.is-resolved .interaction-confirmation-feedback { min-height: 0; }
</style>

<style scoped src="./confirmation-gate.css"></style>
<style scoped src="./interaction-choice.css"></style>

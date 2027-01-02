<template>
  <div class="notif-page">
    <div class="page-header">
      <div>
        <h2 class="page-title">{{ t('adminNotifications.title') }}</h2>
        <p class="page-desc">{{ t('adminNotifications.description') }}</p>
      </div>
    </div>

    <div class="content-grid admin-page-panels">
      <!-- 编辑区 -->
      <div class="compose-card">
        <div class="compose-title">{{ t('adminNotifications.compose') }}</div>

        <div class="field">
          <label class="form-field-title">{{ t('adminNotifications.titleLabel') }} <span class="opt">{{ t('adminNotifications.optional') }}</span></label>
          <input v-model="form.title" :placeholder="t('adminNotifications.titlePlaceholder')" maxlength="100" class="text-input" />
        </div>

        <div class="field">
          <label class="form-field-title">{{ t('adminNotifications.contentLabel') }} <span class="opt">{{ t('adminNotifications.markdownOptional') }}</span></label>
          <textarea v-model="form.content" rows="4" :placeholder="t('adminNotifications.contentPlaceholder')" class="text-input textarea" />
        </div>

        <div class="field">
          <label class="form-field-title">{{ t('adminNotifications.channel') }}</label>
          <div class="channel-row">
            <button v-for="c in CHANNELS" :key="c.value"
                    class="channel-chip" :class="{ active: form.channel === c.value }"
                    @click="form.channel = c.value" :title="c.hint">
              {{ c.label }}
            </button>
          </div>
          <span class="channel-hint">{{ CHANNELS.find(c => c.value === form.channel)?.hint }}</span>
        </div>

        <div class="field" v-if="form.channel !== 'center'">
          <label class="form-field-title">{{ t('adminNotifications.ttl') }}</label>
          <div class="channel-row">
            <button v-for="t in BUBBLE_TTLS" :key="String(t.value)"
                    class="channel-chip" :class="{ active: form.bubbleTtl === t.value }"
                    @click="form.bubbleTtl = t.value">
              {{ t.label }}
            </button>
          </div>
          <span class="channel-hint">{{ t('adminNotifications.ttlHint') }}</span>
        </div>

        <!-- 预览（与用户端咕咕玻璃气泡 1:1 一致） -->
        <div class="preview-label">{{ t('adminNotifications.preview') }}</div>
        <div class="preview-bubble" :class="{ 'pv-bare': !form.title }">
          <button class="pv-close" tabindex="-1">
            <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <line x1="1.5" y1="1.5" x2="8.5" y2="8.5"/><line x1="8.5" y1="1.5" x2="1.5" y2="8.5"/>
            </svg>
          </button>
          <div v-if="form.title || !form.content" class="pv-head">
            <span class="pv-dot" />
            <div class="pv-title">{{ form.title || t('adminNotifications.defaultTitle') }}</div>
          </div>
          <MarkdownView v-if="form.content" class="pv-content md-nb" :text="form.content" render-math />
        </div>

        <div v-if="err" class="err-msg">{{ err }}</div>

        <button class="send-btn" :disabled="sending || (!form.title.trim() && !form.content.trim())" @click="send">
          <svg v-if="sending" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="spinning-inf"><path d="M12 7A5 5 0 1 1 7 2"/></svg>
          <svg v-else width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2L2 8l4 2 2 4 2-6z"/></svg>
          {{ t('adminNotifications.sendAll') }}
        </button>
      </div>

      <!-- 历史 -->
      <div class="history-card">
        <div class="history-header">
          <span class="compose-title">{{ t('adminNotifications.history') }}</span>
          <RefreshButton :loading="refreshingHistory" :disabled="loadingHistory" @click="loadHistory" :title="t('adminNotifications.refresh')" />
        </div>

        <div v-if="!history.length && !loadingHistory" class="admin-state admin-state--compact">{{ t('adminNotifications.empty') }}</div>

        <div class="history-list">
          <div v-for="n in history" :key="n.id" class="history-row">
            <div class="hr-dot" />
            <div class="hr-body">
              <div class="hr-title">{{ n.title }}</div>
              <div v-if="n.content" class="hr-content">{{ n.content }}</div>
              <div class="hr-meta">{{ fmtTime(n.created_at) }} · {{ n.target === 'all' ? t('adminNotifications.allUsers') : n.target }}</div>
            </div>
            <button class="del-btn" @click="deleteRecord(n.id)" :title="t('adminNotifications.delete')">
              <svg width="11" height="11" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                <line x1="1.5" y1="1.5" x2="8.5" y2="8.5"/><line x1="8.5" y1="1.5" x2="1.5" y2="8.5"/>
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAdminStore } from '@/stores/admin'
import { showAppError, showAppNotice } from '@/composables/core/useAppToast'
import MarkdownView from '@/components/common/content/MarkdownView.vue'
import { fmtLocalDateTime } from '@/utils/dateAttribution'
import RefreshButton from '@/components/common/controls/RefreshButton.vue'

const admin = useAdminStore()
const { t } = useI18n()

const CHANNELS = computed(() => [
  { value: 'both', label: t('adminNotifications.both'), hint: t('adminNotifications.bothHint') },
  { value: 'bubble', label: t('adminNotifications.bubble'), hint: t('adminNotifications.bubbleHint') },
  { value: 'center', label: t('adminNotifications.center'), hint: t('adminNotifications.centerHint') },
])
// 气泡时限：过了这个时间，再登录的用户不再补弹（永久=只要没被更新的气泡顶掉就一直能补弹）
const BUBBLE_TTLS = computed(() => [
  { value: null, label: t('adminNotifications.permanent') },
  { value: 24, label: t('adminNotifications.days', { count: 1 }) },
  { value: 72, label: t('adminNotifications.days', { count: 3 }) },
  { value: 168, label: t('adminNotifications.days', { count: 7 }) },
])
const form = reactive({ title: '', content: '', channel: 'both', bubbleTtl: 24 as number | null })
const sending = ref(false)
const err = ref('')
const history = ref<any[]>([])
const loadingHistory = ref(false)
const refreshingHistory = ref(false)

async function send() {
  if (!form.title.trim() && !form.content.trim()) return
  err.value = ''
  sending.value = true
  try {
    const res = await admin.authFetch('/api/v1/admin/notifications/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: form.title, content: form.content, target: 'all',
        bubble:  form.channel !== 'center',   // both / bubble → 弹气泡
        persist: form.channel !== 'bubble',   // both / center → 进通知中心
        bubble_ttl_hours: form.channel !== 'center' ? form.bubbleTtl : null,  // 时限只对气泡有意义
      }),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    showAppNotice(t('adminNotifications.sent'))
    form.title = ''
    form.content = ''
    await loadHistory()
  } catch (e) {
    err.value = t('adminNotifications.sendFailed', { message: e instanceof Error ? e.message : e })
  } finally {
    sending.value = false
  }
}

async function loadHistory() {
  loadingHistory.value = true
  refreshingHistory.value = true
  setTimeout(() => { refreshingHistory.value = false }, 550)
  try {
    const res = await admin.authFetch('/api/v1/admin/notifications/history')
    if (!res.ok) throw new Error()
    history.value = await res.json()
  } catch {}
  finally { loadingHistory.value = false }
}

async function deleteRecord(id: number) {
  try {
    const res = await admin.authFetch(`/api/v1/admin/notifications/history/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      const body = await res.json().catch(() => null)
      showAppError(body?.detail || body?.error?.message || t('errors.requestFailed'))
      return
    }
    history.value = history.value.filter(n => n.id !== id)
  } catch {
    showAppError(t('errors.requestFailed'))
  }
}

function fmtTime(iso: string) {
  return fmtLocalDateTime(iso).replace(/^(\d{4})-0?(\d+)-0?(\d+) /, '$2/$3 ')
}

onMounted(loadHistory)
</script>

<style scoped>
.notif-page { min-height: 100%; padding-bottom: var(--admin-page-bottom); font-family: var(--font-sans, sans-serif); }


.content-grid {
  display: grid; grid-template-columns: 380px minmax(0, 1fr);
  gap: var(--admin-page-panel-gap); padding-inline: var(--admin-page-inset); align-items: start;
}

.compose-card, .history-card {
  background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.08);
  border-radius: 14px; padding: 22px 22px 18px; min-width: 0;
}
.compose-title {
  font-size: var(--font-size-ui); font-weight: var(--font-weight-medium); color: var(--content-heading);
  margin-bottom: 18px;
}

.field { margin-bottom: var(--space-lg); }
.opt { font-weight: var(--font-weight-regular); text-transform: none; letter-spacing: 0; color: var(--content-tertiary); }
.text-input {
  width: 100%; box-sizing: border-box;
  background: var(--input-bg); border: 1px solid var(--input-border);
  border-radius: 10px; padding: 9px var(--space-md);
  font-size: var(--font-size-ui); color: var(--input-fg); font-family: inherit;
  outline: none; caret-color: var(--input-caret-color);
  box-shadow: var(--input-hover-shadow), 0 0 0 0 transparent;
  transition: background-color var(--motion-hover-control) var(--motion-ease-standard), border-color var(--motion-hover-control) var(--motion-ease-standard), box-shadow var(--motion-hover-control) var(--motion-ease-standard), color var(--motion-hover-control) var(--motion-ease-standard);
}
input.text-input { padding-block: 0; }
.text-input:hover:not(:disabled) { background: var(--input-bg-hover); border-color: var(--input-border-hover); }
.text-input:focus:not(:disabled) { background: var(--input-bg-focus); border-color: var(--input-border-focus); box-shadow: var(--input-hover-shadow); }

.textarea { resize: none; line-height: 1.6; }

/* 发布渠道选择 */
.channel-row { display: flex; gap: var(--space-sm); flex-wrap: wrap; }
.channel-chip {
  padding: 6px var(--space-md); border-radius: 8px; cursor: pointer; font-size: var(--font-size-sm); font-family: inherit;
  background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12);
  color: var(--content-body); transition: all 0.12s; outline: none;
}
.channel-chip:hover { border-color: color-mix(in srgb, var(--action-primary) 50%, transparent); color: var(--content-primary); }
.channel-chip.active {
  background: color-mix(in srgb, var(--action-primary) 25%, transparent); border-color: color-mix(in srgb, var(--action-primary) 70%, transparent); color: #fff; font-weight: var(--font-weight-medium);
}
.channel-hint { display: block; margin-top: 7px; font-size: var(--font-size-xs); color: var(--content-secondary); }

.preview-label {
  font-size: var(--font-size-xs); font-weight: var(--font-weight-medium); color: var(--content-secondary);
  margin-bottom: var(--space-sm);
}
/* 与用户端 NotificationBubble 1:1 一致的玻璃气泡：纵向布局、✕ 右上角、内容占满整宽 */
.preview-bubble {
  display: flex; flex-direction: column; gap: var(--space-xs);
  padding: 13px 15px 15px;
  background: rgba(255,255,255,0.9);
  backdrop-filter: blur(28px); -webkit-backdrop-filter: blur(28px);
  border: 1px solid rgba(255,255,255,0.65);
  border-radius: var(--card-radius); position: relative; overflow: hidden; margin-bottom: 18px;
  box-shadow: 0 10px 30px rgba(0,0,0,0.25), inset 0 1px 0 rgba(255,255,255,0.9);
}
.pv-close {
  position: absolute; top: 9px; right: 9px; z-index: 1;
  width: 26px; height: 26px; border-radius: 7px;
  border: none; background: none; color: rgba(40,44,62,0.55);
  display: flex; align-items: center; justify-content: center; padding: 0;
  cursor: default; pointer-events: none;
}
.pv-close svg { display: block; }
.pv-head { display: flex; align-items: center; gap: var(--space-sm); padding-right: 28px; }
.pv-dot {
  width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0;
  background: linear-gradient(135deg, var(--action-primary-fill), var(--action-primary-fill-hover));
}
.pv-title { flex: 1; min-width: 0; font-size: var(--font-size-ui); font-weight: var(--font-weight-medium); color: #2b2d3c; line-height: 1.3; }
.pv-content { font-size: var(--font-size-sm); color: rgba(40,44,62,0.62); line-height: 1.5; word-break: break-word; overflow-wrap: break-word; }
.pv-bare .pv-content::before { content: ''; float: right; width: 30px; height: 22px; }

/* 预览气泡内的 markdown 排版（与用户端 NotificationBubble 一致，深色文字配浅色玻璃） */
.pv-content.md-nb { font-size: var(--font-size-sm); line-height: 1.5; color: rgba(40,44,62,0.62); word-break: break-word; }
.md-nb :deep(> :first-child) { margin-top: 0; }
.md-nb :deep(> :last-child)  { margin-bottom: 0; }
.md-nb :deep(p) { margin: 0 0 6px; }
.md-nb :deep(h1), .md-nb :deep(h2), .md-nb :deep(h3),
.md-nb :deep(h4), .md-nb :deep(h5), .md-nb :deep(h6) { margin: var(--space-sm) 0 var(--space-xs); font-weight: var(--font-weight-semibold); line-height: 1.3; color: #2b2d3c; }
.md-nb :deep(h1) { font-size: var(--font-size-md); } .md-nb :deep(h2) { font-size: var(--font-size-md); } .md-nb :deep(h3) { font-size: var(--font-size-ui); }
.md-nb :deep(h4), .md-nb :deep(h5), .md-nb :deep(h6) { font-size: var(--font-size-sm); }
.md-nb :deep(strong) { font-weight: var(--font-weight-semibold); color: #2b2d3c; }
.md-nb :deep(em) { font-style: italic; }
.md-nb :deep(a) { color: #6266c4; text-decoration: underline; text-underline-offset: 2px; }
.md-nb :deep(ul), .md-nb :deep(ol) { margin: var(--space-xs) 0 6px; padding-left: 18px; }
.md-nb :deep(li) { margin: 2px 0; }
.md-nb :deep(li > p) { margin: 0; }
.md-nb :deep(pre) { margin: 6px 0; padding: 9px 11px; border-radius: 9px; background: rgba(20,22,40,0.07); overflow-x: auto; }
.md-nb :deep(pre code) { font-family: var(--font-family-mono); background: none; color: #2b2d3c; padding: 0; font-size: var(--font-size-xs); line-height: 1.5; }
.md-nb :deep(blockquote) { margin: 6px 0; padding: 2px 0 2px 10px; border-left: 2.5px solid color-mix(in srgb, var(--action-primary) 45%, transparent); color: rgba(40,44,62,0.5); }
.md-nb :deep(hr) { border: none; border-top: 1px solid var(--content-divider); margin: var(--space-sm) 0; }
.md-nb :deep(table) { border-collapse: collapse; margin: 6px 0; font-size: var(--font-size-xs); width: 100%; }
.md-nb :deep(th), .md-nb :deep(td) { border: 1px solid rgba(0,0,0,0.14); padding: var(--space-xs) 7px; text-align: left; }
.md-nb :deep(th) { background: color-mix(in srgb, var(--action-primary) 12%, transparent); font-weight: var(--font-weight-medium); }
.md-nb :deep(img) { max-width: 100%; border-radius: 8px; margin: var(--space-xs) 0; }

.err-msg { color: #e07070; font-size: var(--font-size-sm); margin-bottom: var(--space-md); }

.send-btn {
  width: 100%; display: flex; align-items: center; justify-content: center; gap: var(--space-sm);
  padding: 10px 0; border: none; border-radius: 10px;
  background: var(--action-primary-bg); color: var(--content-on-accent);
  font-size: var(--font-size-ui); font-weight: var(--font-weight-medium); cursor: pointer; font-family: inherit;
  box-shadow: none; transition: filter var(--motion-hover-control) var(--motion-ease-standard);
}
.send-btn:hover:not(:disabled) { filter: brightness(1.1); }
.send-btn:disabled { opacity: 0.4; cursor: not-allowed; }

/* 历史 */
.history-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--space-lg); }
/* 刷新按钮 .icon-btn 用 Admin 全局样式（AdminApp.vue） */


.history-list { display: flex; flex-direction: column; gap: var(--space-sm); }
.history-row {
  display: flex; align-items: flex-start; gap: var(--space-sm);
  padding: var(--space-md) 14px; border-radius: 10px;
  background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06);
  transition: background 0.12s;
}
.history-row:hover { background: rgba(255,255,255,0.06); }
.hr-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; margin-top: var(--space-xs); background: linear-gradient(135deg, var(--action-primary-fill), var(--action-primary-fill-hover)); }
.hr-body { flex: 1; min-width: 0; }
.hr-title { font-size: var(--font-size-ui); font-weight: var(--font-weight-medium); color: var(--content-heading); }
.hr-content { font-size: var(--font-size-sm); color: var(--content-secondary); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hr-meta { font-size: var(--font-size-xs); color: var(--content-tertiary); margin-top: 5px; }
.del-btn {
  flex-shrink: 0; width: 22px; height: 22px; border-radius: 6px;
  border: none; background: transparent; color: var(--content-tertiary);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; transition: background 0.12s, color 0.12s; padding: 0;
}
.del-btn:hover { background: rgba(200,80,80,0.15); color: rgba(220,100,100,0.8); }

/* Spinner */
@keyframes spin { to { transform: rotate(360deg); } }
.spinning-inf { animation: spin 0.8s linear infinite; }   /* 发送中持续转；刷新按钮用全局 .icon-btn.spinning（转一圈） */

</style>

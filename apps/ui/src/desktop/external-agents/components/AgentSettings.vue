<script setup lang="ts">
import { computed, onScopeDispose, reactive, ref, watch } from 'vue'
import { nativeProviders } from '@gugu/external-agents/contracts'
import Icon from '@/components/common/icons/Icon.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'
import SegmentedControl from '@/components/common/controls/SegmentedControl.vue'
import ToggleSwitch from '@/components/common/controls/ToggleSwitch.vue'
import PageLoadingState from '@/components/common/feedback/PageLoadingState.vue'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import { errorMessage, showAppError } from '@/composables/core/useAppToast'
import AgentDriverIcon from './AgentDriverIcon.vue'
import HarnessUsageIndicator from './HarnessUsageIndicator.vue'
import { createExternalClient } from '../client'
import { useExternalAgents } from '../composables/useExternalAgents'
import { label, local } from '../utils/locale'
import { loginLabel, manual } from '../utils/login'
import { CONNECTION_STATE_LABELS } from '../utils/labels'
import type { NativeDriver } from '../types'

const props = defineProps<{ initialDriver?: NativeDriver }>()
const drivers: NativeDriver[] = ['codex', 'antigravity', 'dsh', 'minimax', 'workbuddy']
const id = ref<NativeDriver>(props.initialDriver ?? 'codex')
const service = createExternalClient()
const agents = useExternalAgents(service, true)
const conn = computed(() => agents.connections.value.find(c => c.driverId === id.value))
const installations = ref<Awaited<ReturnType<typeof service.installations>>>()
const installationOptions = computed(() => [
  { value: '', label: local('自动选择', 'Automatic', '自動選択') },
  ...installations.value?.options.map(option => ({
    value: option.key,
    label: (option.kind === 'desktop' ? local('桌面版', 'Desktop', 'デスクトップ版') : 'CLI') + ' · ' + option.path,
  })) ?? [],
])
let installationLoad = 0
async function refreshInstallations(driver: NativeDriver) {
  const sequence = ++installationLoad
  try {
    const result = await service.installations(driver)
    if (!disposed && driver === id.value && sequence === installationLoad) installations.value = result
  } catch (e) {
    if (!disposed && driver === id.value && sequence === installationLoad) showAppError(errorMessage(e))
  }
}
function chooseInstallation(key: string) {
  const driver = id.value
  void run(async () => {
    await service.selectInstallation(driver, key)
    await agents.probe(driver, true)
    if (driver === id.value) await refreshInstallations(driver)
  })
}
const provider = computed(() => nativeProviders[id.value])
const failureLabel = computed(() => {
  switch (conn.value?.failureStage) {
    case 'discovery': return local('客户端检测失败', 'Client detection failed', 'クライアントの検出に失敗しました')
    case 'version':
    case 'startup': return local('客户端启动失败', 'Client startup failed', 'クライアントの起動に失敗しました')
    case 'handshake': return local('客户端握手失败', 'Client handshake failed', 'クライアントとの接続初期化に失敗しました')
    case 'login': return local('登录验证失败', 'Sign-in verification failed', 'ログインの確認に失敗しました')
    default: return ''
  }
})
const pending = ref(false)
const busy = computed(() => pending.value || !!agents.changingMcp.value || agents.locating.value)
const enabledLabel = local('启用智能体', 'Enable agent', 'エージェントを有効化')
const usageLabel = local('在侧栏显示额度', 'Show usage in sidebar', 'サイドバーに利用状況を表示')
const signOut = local('退出登录', 'Sign out', 'ログアウト')
const change = local('切换账号', 'Switch account', 'アカウントを切り替え')
const detect = local('重新检测', 'Detect again', '再検出')

async function run(task: () => Promise<unknown>) {
  if (busy.value) return
  pending.value = true
  try { await task() }
  catch (e) { showAppError(errorMessage(e)) }
  finally { pending.value = false }
}
const detecting = reactive(new Set<NativeDriver>())
let disposed = false
onScopeDispose(() => { disposed = true })
watch(id, async driver => {
  installations.value = undefined
  if (detecting.has(driver)) return
  detecting.add(driver)
  try {
    await agents.probe(driver, false)
    if (driver === id.value && !disposed) await refreshInstallations(driver)
  }
  finally { detecting.delete(driver) }
}, { immediate: true })

function apply(action: 'enabled' | 'showUsage' | 'switch' | 'logout', value = false) {
  const driver = id.value
  const previous = conn.value
  void run(async () => {
    if (action !== 'showUsage' && !value) {
      const text = action === 'enabled' ? local('停用', 'Disable', '無効化') : action === 'switch' ? change : signOut
      if (!await confirmDialog({
        title: text + ' · ' + provider.value.name,
        message: local('会话会保留，自动批准和咕咕 MCP 授权将重置。此操作仅影响咕咕里的连接。',
          'Sessions are kept. Auto-approval and Gugu MCP access will reset for this connection only.',
          '会話は保持され、この接続の自動承認と Gugu MCP 権限がリセットされます。'),
        cancelText: label('取消'), confirmText: text, tone: 'danger',
      }) || disposed || previous !== conn.value) return
    }
    if (action === 'enabled' || action === 'showUsage') await service.configure(driver, action, value)
    else if (driver === 'antigravity') await service.signOut()
    if (!disposed) await agents.probe(driver, action === 'switch', action === 'switch')
  })
}
</script>

<template>
  <div class="agent-settings">
    <SegmentedControl class="driver-picker" :active-index="drivers.indexOf(id)">
      <button v-for="key in drivers" :key="key" type="button" :disabled="busy" :aria-pressed="id === key" @click="id = key">
        <AgentDriverIcon :driver-id="key" :size="15" />{{ key === 'dsh' ? 'DSH' : nativeProviders[key].name }}
      </button>
    </SegmentedControl>
    <PageLoadingState v-if="!conn && (pending || detecting.has(id))" />
    <ActionButton size="sm" v-else-if="!conn" fit variant="secondary" @click="run(() => agents.probe(id))">{{ detect }}</ActionButton>
    <template v-else>
      <div class="setting">
        <div><strong>{{ conn.displayName }}</strong> <small v-if="conn.version">v{{ conn.version }}</small>
          <div class="connection-status">
            <span role="status" :class="{ 'connection-error': conn.enabled !== false && failureLabel }">
              {{ conn.enabled === false ? local('已停用', 'Disabled', '無効') : failureLabel || CONNECTION_STATE_LABELS[conn.state] }}
            </span>
            <button v-if="conn.enabled !== false" class="detect-button" type="button" :disabled="busy"
              @click="run(() => agents.probe(id, true, false, true))">
              <Icon name="action.refresh" :size="13" aria-hidden="true" />{{ detect }}
            </button>
          </div>
        </div>
        <ToggleSwitch :model-value="conn.enabled !== false" :aria-label="enabledLabel" :disabled="busy" @update:model-value="apply('enabled', $event)" />
      </div>
      <template v-if="conn.enabled !== false">
        <div class="setting">
          <div>{{ local('账号', 'Account', 'アカウント') }} <small v-if="conn.state === 'available'">{{ conn.accountLabel }}</small>
            <p v-if="conn.state === 'not_installed' || conn.state === 'installed' || conn.state === 'needs_login'">{{ label(conn.installHint) }}</p>
            <p v-else-if="conn.state === 'available' && manual(id)">{{ id === 'workbuddy' ? local('微信登录', 'WeChat', 'WeChat') : 'Google' }} · {{ local('咕咕独立登录', 'Separate Gugu login', 'Gugu 専用ログイン') }}</p>
            <p v-else-if="conn.state === 'available'">{{ local('使用原生客户端凭据，切换账号后请重新检测。', 'Uses native credentials. Detect again after switching accounts.', '元のクライアントでアカウントを変更後、再検出してください。') }}</p>
          </div>
          <template v-if="id === 'antigravity' && conn.state === 'available'">
            <ActionButton size="sm" fit variant="secondary" :disabled="busy" @click="apply('switch')">{{ change }}</ActionButton>
            <ActionButton size="sm" fit variant="secondary" :disabled="busy" @click="apply('logout')">{{ signOut }}</ActionButton>
          </template>
          <ActionButton size="sm" v-else-if="id === 'minimax' && (['installed', 'needs_login', 'available'].includes(conn.state) || conn.failureStage === 'login')" fit :variant="conn.state === 'available' ? 'secondary' : 'primary'" :disabled="busy"
            @click="run(() => agents.probe(id,true,true))">{{ agents.loggingIn.value ? local('等待授权', 'Authorizing…', '認証中') : conn.state === 'available' ? local('重新登录', 'Sign in again', '再ログイン') : loginLabel(conn) }}</ActionButton>
          <ActionButton size="sm" v-else-if="manual(id) && (['installed', 'needs_login'].includes(conn.state) || conn.failureStage === 'login')" fit :disabled="busy"
            @click="run(() => agents.probe(id,true,true))">{{ agents.loggingIn.value ? local('等待授权', 'Authorizing…', '認証中') : loginLabel(conn) }}</ActionButton>
        </div>
        <div class="setting installation-setting">
          <div>{{ local('客户端位置', 'Client location', 'クライアントの場所') }}
            <p>{{ conn.customLocation ? local('手动选择', 'Custom', '手動選択') : local('自动检测', 'Automatic', '自動検出') }} · {{ installations?.current || conn.cliCommand }}</p>
          </div>
          <SelectPopup :options="installationOptions" :model-value="installations?.selected ?? ''"
            :aria-label="local('客户端来源', 'Client source', 'クライアントの取得元')"
            :disabled="busy || !installations" @update:model-value="chooseInstallation" />
          <ActionButton fit variant="secondary" :disabled="busy" @click="async () => {
            const driver = id
            await agents.locate(driver)
            if (driver === id) await refreshInstallations(driver)
          }">{{ local('选择程序', 'Choose app', 'アプリを選択') }}</ActionButton>
        </div>
        <div class="setting">
          <div>{{ local('咕咕 MCP', 'Gugu MCP', 'Gugu MCP') }}</div>
          <ToggleSwitch aria-label="MCP" :model-value="!!conn.mcpEnabled" :disabled="busy || (!conn.mcpEnabled && conn.state !== 'available')" @update:model-value="agents.toggleMcp(conn)" />
        </div>
        <div v-if="provider.usageInterval" class="setting">
          <div>{{ usageLabel }}</div>
          <ToggleSwitch :aria-label="usageLabel" :model-value="conn.showUsage !== false" :disabled="busy" @update:model-value="apply('showUsage', $event)" />
        </div>
        <HarnessUsageIndicator v-if="provider.usageInterval && conn.state === 'available'" inline :wallet="id === 'dsh'"
          :state="conn.usageState" :name="conn.displayName" @retry="agents.refreshUsage(id,true)" />
      </template>
    </template>
  </div>
</template>

<style scoped>
.installation-path { overflow-wrap: anywhere; }
.agent-settings { padding: var(--settings-divider-gap) var(--space-xl); font-size: var(--font-size-sm); color: var(--content-primary); }
.driver-picker { --pill-radius: var(--radius-sm); display: flex; flex-wrap: wrap; padding: var(--space-xs); gap: var(--option-gap); background: var(--surface-soft); border-radius: var(--radius-md); margin-bottom: 0; }
.driver-picker button { display: flex; align-items: center; justify-content: center; gap: var(--space-xs); flex: 1 0 auto; padding-inline: var(--space-md); min-height: var(--control-height-sm); border-radius: var(--radius-sm); border: 1px solid transparent; background: transparent; font: inherit; color: var(--content-secondary); cursor: pointer; }
.driver-picker button:hover:not([aria-pressed=true]) { background: var(--surface-soft); }
.driver-picker button[aria-pressed=true] { color: var(--content-primary); font-weight: var(--font-weight-medium); }
.setting { display: flex; gap: var(--space-xs); align-items: center; padding-block: var(--settings-divider-gap); border-bottom: 1px solid var(--panel-divider); }
.setting > div { flex: 1; min-width: 0; overflow-wrap: anywhere; }
@container (max-width: 460px) {
  .installation-setting { flex-wrap: wrap; }
  .installation-setting > div:first-child { flex-basis: 100%; }
}
.setting:last-child { border: 0; padding-bottom: 0; }
.connection-status { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-xs); color: var(--content-secondary); font-size: var(--font-size-xs); }
.connection-error { color: var(--status-danger); }
.detect-button {
  position: relative;
  isolation: isolate;
  display: inline-flex;
  align-items: center;
  gap: var(--space-xs);
  min-height: 0;
  padding: 2px var(--space-xs);
  border: 0;
  border-radius: var(--radius-xs);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  transition: color var(--motion-hover-control) var(--motion-ease-standard);
}
.detect-button::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  border-radius: var(--radius-xs);
  background: var(--surface-soft-hover);
  opacity: 0;
  transition: opacity var(--motion-hover-control) var(--motion-ease-standard);
}
.detect-button:hover:not(:disabled) { color: var(--content-primary); }
.detect-button:hover:not(:disabled)::before { opacity: 1; }
.detect-button:disabled { cursor: default; color: var(--content-secondary); }
p, small { color: var(--content-secondary); font-size: var(--font-size-xs); margin: var(--space-xs) 0 0; }
</style>

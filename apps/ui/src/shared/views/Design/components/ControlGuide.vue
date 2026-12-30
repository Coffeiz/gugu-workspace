<script setup lang="ts">
import { ref } from 'vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'
import Icon from '@/components/common/icons/Icon.vue'
import SegmentedTabs from '@/components/common/controls/SegmentedTabs.vue'
import SelectPopup from '@/components/common/controls/SelectPopup.vue'
import ToggleSwitch from '@/components/common/controls/ToggleSwitch.vue'
import { tokenCatalog } from '../data/tokenCatalog'

const sizes = tokenCatalog.filter(item => item.variable.startsWith('--control-height-'))
const styles = getComputedStyle(document.documentElement)
const enabled = ref(true)
const action = ref('')
const format = ref('简洁')
const view = ref('list')
const folder = ref('personal')
const name = ref('工作台')
const saved = ref(name.value)
const folders = [{ label: '个人文件', value: 'personal' }, { label: '项目文件', value: 'project' }]
const tabs = [{ key: 'list', label: '列表' }, { key: 'grid', label: '网格' }]
const variants = [{ key: 'secondary', label: '查看' }, { key: 'danger', label: '删除' }, { key: 'primary', label: '连接' }] as const
</script>

<template>
  <div class="controls">
    <div class="scale">
      <div v-for="size in sizes" :key="size.variable">
        <strong>{{ size.name }} · {{ styles.getPropertyValue(size.variable).trim() }}</strong>
        <code>{{ size.variable }}</code>
        <span>{{ size.description }}</span>
        <i aria-hidden="true" :style="{ height: 'var(' + size.variable + ')' }" />
      </div>
    </div>
    <div class="samples">
      <article>
        <h3 class="pm-section-label">行内操作与选择</h3>
        <div class="pm-field-row">
          <span class="pm-field-name">启用按钮和胶囊</span>
          <ToggleSwitch v-model="enabled" aria-label="启用按钮和胶囊" />
        </div>
        <div class="pm-field-row">
          <div class="pm-field-desc"><span class="pm-field-name">消息格式</span><span class="pm-field-hint">胶囊间隔 XS</span></div>
          <div class="pm-style-group">
            <button v-for="item in ['简洁', '完整']" :key="item" type="button" class="choice-chip"
              :class="{ active: format === item }" :aria-pressed="format === item" :disabled="!enabled" @click="format = item">{{ item }}</button>
          </div>
        </div>
        <div class="pm-field-row">
          <span class="pm-field-name">默认视图</span>
          <SegmentedTabs v-model="view" :tabs="tabs" aria-label="默认视图" />
        </div>
        <div class="actions">
          <ActionButton v-for="variant in variants" :key="variant.key" size="sm" fit :variant="variant.key"
            :disabled="!enabled" @click="action = variant.label">{{ variant.label }}</ActionButton>
        </div>
        <div class="pm-field-row">
          <div class="pm-field-desc">
            <span class="pm-field-name">纯图标按钮</span>
            <span class="pm-field-hint">icon-only · 行内 SM 30×30，表单 MD 36×36</span>
          </div>
          <div class="actions">
            <ActionButton icon-only size="sm" flat variant="danger" title="删除示例" aria-label="删除示例"
              :disabled="!enabled" @click="action = '删除示例'"><Icon name="action.delete" size="sm" /></ActionButton>
            <ActionButton icon-only variant="glass" title="编辑示例" aria-label="编辑示例"
              :disabled="!enabled" @click="action = '编辑示例'"><Icon name="action.edit" size="sm" /></ActionButton>
          </div>
        </div>
        <span class="pm-field-hint" role="status">{{ action ? `已点击「${action}」，仅作演示。` : '可试点按钮，不会修改数据。' }}</span>
      </article>
      <article class="settings-controls">
        <h3 class="pm-section-label">个人设置表单</h3>
        <span class="pm-field-hint">文字输入和同行按钮用 MD，设置下拉框与独立操作用 SM。同组按钮间距用 XS（4px），普通表单用 MD。</span>
        <div class="pm-field-row">
          <span class="pm-field-name">保存位置</span>
          <div class="actions">
            <SelectPopup v-model="folder" :options="folders" aria-label="保存位置" />
            <ActionButton fit variant="secondary" :disabled="folder === 'personal'" @click="folder = 'personal'">恢复默认</ActionButton>
          </div>
        </div>
        <div class="pm-field-desc">
          <label class="form-field-title" for="guide-workspace-name">工作区名称</label>
          <div class="actions">
            <input id="guide-workspace-name" v-model="name" class="form-input" />
            <ActionButton fit variant="secondary" @click="name = '工作台'">重置</ActionButton>
          </div>
        </div>
        <span class="pm-field-hint">编辑名称后可试用保存或取消，刷新页面即恢复。</span>
        <div class="actions">
          <ActionButton fit variant="secondary" @click="name = saved">取消</ActionButton>
          <ActionButton fit :disabled="!name.trim() || name === saved" @click="saved = name">保存</ActionButton>
        </div>
      </article>
    </div>
  </div>
</template>

<style scoped>
.controls { display: grid; gap: var(--space-md); }
.scale, .samples { display: grid; gap: var(--space-md); }
.scale { grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); }
.samples { grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); }
.scale > div, article { min-width: 0; display: flex; flex-direction: column; padding: var(--space-lg); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); }
.scale > div { gap: var(--space-xs); color: var(--content-secondary); font-size: var(--font-size-sm); }
.scale strong { color: var(--content-heading); font-size: var(--font-size-ui); }
.scale code { font-family: var(--font-mono); overflow-wrap: anywhere; }
.scale i { margin-top: auto; background: var(--surface-soft); border-inline-start: 2px solid var(--action-primary); border-radius: var(--radius-compact); }
article { container-type: inline-size; gap: var(--space-sm); }
.pm-field-row { flex-wrap: wrap; row-gap: var(--space-sm); }
.actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: var(--space-xs); }
article > .actions:last-child { margin-top: auto; padding-top: var(--settings-divider-gap); border-top: 1px solid var(--panel-divider); }
.actions input { flex: 1 1 100px; min-width: 0; }
</style>

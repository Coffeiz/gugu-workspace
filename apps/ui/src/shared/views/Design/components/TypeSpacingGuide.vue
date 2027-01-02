<script setup lang="ts">
import { tokenCatalog } from '../data/tokenCatalog'

const roles = [
  ['一级页面', '工作台', 'xl', 'semibold', 'tight', 'heading'],
  ['弹窗与栏标题', '通用设置', 'lg', 'semibold', 'tight', 'heading'],
  ['面板小标题', '文件预览', 'md', 'semibold', 'ui', 'heading'],
  ['会话顶栏', '部署构建', 'md', 'medium', 'ui', 'primary'],
  ['阅读正文', '今天的任务已完成。', 'md', 'regular', 'body', 'body'],
  ['设置分组', '即时通讯', 'ui', 'semibold', 'ui', 'heading'],
  ['字段、按钮、选中项', '文件打开方式', 'ui', 'medium', 'ui', 'primary'],
  ['导航与列表', '智能体', 'ui', 'regular', 'ui', 'body'],
  ['说明', '优先使用内置预览', 'sm', 'regular', 'body', 'secondary'],
  ['时间与元信息', '昨天 13:31', 'xs', 'regular', 'ui', 'tertiary'],
  ['导航分组', '工作台', 'xs', 'semibold', 'ui', 'tertiary'],
] as const
const spaces = tokenCatalog.filter(t => t.variable.startsWith('--space-'))
spaces.unshift(...tokenCatalog.filter(t => t.variable === '--option-gap'))
const styles = getComputedStyle(document.documentElement)
function value(name: string) {
  return styles.getPropertyValue(name).trim()
}
</script>

<template>
  <section id="type-spacing" class="guide">
    <article>
      <h3>字号与字重</h3>
      <p>常规界面用 400、500、600 三档。分组标题保持高对比度，700 留给特殊展示。</p>
      <div v-for="[role, sample, size, weight, line, color] in roles" :key="role" class="role">
        <div>
          <small>{{ role }}</small>
          <span :style="{
            fontSize: 'var(--font-size-' + size + ')',
            fontWeight: 'var(--font-weight-' + weight + ')',
            lineHeight: 'var(--line-height-' + line + ')',
            color: 'var(--content-' + color + ')',
          }">{{ sample }}</span>
        </div>
        <div>
          <code>--font-size-{{ size }} · {{ value('--font-size-' + size) }}</code>
          <code>--font-weight-{{ weight }} · {{ value('--font-weight-' + weight) }}</code>
          <code>--line-height-{{ line }} · {{ value('--line-height-' + line) }}</code>
        </div>
      </div>
    </article>
    <article>
      <h3>内容间距</h3>
      <p>先看内容之间的关系。父容器负责间距，子项不再叠加同方向外边距。</p>
      <div v-for="space in spaces" :key="space.variable" class="space">
        <code>{{ space.variable }} · {{ value(space.variable) }}</code>
        <i aria-hidden="true" :style="{ gap: 'var(' + space.variable + ')' }" />
        <span>{{ space.description }}</span>
      </div>
      <h4>面板与分割线</h4>
      <p><code>--page-panel-gap</code> 桌面工作区用 SM，Web 和 Admin 用 MD。面板内容用 <code>--page-content-inset</code>。</p>
      <p>连续菜单行用 option-gap，独立按钮用 SM。设置项与说明用 XS，字段之间用 SM。横线两侧各留一份 <code>--settings-divider-gap</code>。</p>
    </article>
  </section>
</template>

<style scoped>
.guide { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr)); gap: var(--page-panel-gap); margin-top: var(--space-xl); scroll-margin-top: 84px; }
article { min-width: 0; padding: var(--space-lg); border-radius: var(--radius-sm); border: 1px solid var(--border-subtle); container-type: inline-size; }
h3 { font-size: var(--font-size-lg); }
h4 { margin-top: var(--space-lg); }
p, small { color: var(--content-secondary); font-size: var(--font-size-sm); line-height: var(--line-height-body); }
p { margin-block: var(--space-sm); }
code { font: var(--font-size-xs)/var(--line-height-ui) var(--font-mono); overflow-wrap: anywhere; color: var(--content-secondary); }
.role, .space { display: grid; align-items: center; gap: var(--space-sm); border-top: 1px solid var(--content-divider); padding-block: var(--space-sm); }
.role { grid-template-columns: 1fr auto; }
.role > div { display: grid; gap: var(--space-xs); }
.space { grid-template-columns: 1fr auto; font-size: var(--font-size-ui); }
.space span { grid-column: 1 / -1; }
.space i { display: flex; }
.space i::before, .space i::after { content: ''; background: var(--action-primary); width: var(--space-lg); height: var(--space-md); border-radius: var(--radius-compact); }
@container (max-width: 340px) { .role { grid-template-columns: 1fr; } }
</style>

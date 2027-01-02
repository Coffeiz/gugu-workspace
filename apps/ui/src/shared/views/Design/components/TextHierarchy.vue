<script setup lang="ts">
import { textLevels } from '../data/tokenCatalog'

function opacityValue(variable: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(variable).trim()
}
</script>

<template>
  <article id="text-hierarchy" class="text-hierarchy">
    <h3>文字层级</h3>
    <p>只使用三档文字不透明度。「即时通讯」等内容分区标题即使字号小，也使用最高对比度。</p>
    <dl>
      <div v-for="level in textLevels" :key="level.opacity" class="role-row">
        <dt>{{ level.name }} <span>{{ opacityValue(level.opacity) }}</span></dt>
        <dd class="example" :style="{ color: 'var(' + level.roles[0].variable + ')' }">{{ level.example }}</dd>
        <dd class="role-list">
          <div v-for="role in level.roles" :key="role.variable">
            <code>var({{ role.variable }})</code>
            <span>{{ role.description }}</span>
          </div>
        </dd>
      </div>
    </dl>
    <p>组件直接使用语义颜色。不要在容器上叠加 opacity，输入框占位符保持 opacity 为 1。选中、危险和强调底色上的文字沿用对应组件令牌。</p>
  </article>
</template>

<style scoped>
.text-hierarchy { scroll-margin-top: 80px; container-type: inline-size; min-width: 0; }
h3 { color: var(--content-heading); font-size: var(--font-size-md); }
p, dd { color: var(--content-secondary); font-size: var(--font-size-sm); line-height: var(--line-height-body); }
p { margin-top: var(--space-xs); }
dl { margin-block: var(--space-md); }
.role-row {
  display: grid;
  grid-template-columns: 8rem minmax(0, 1fr) minmax(0, 2.5fr);
  align-items: center;
  gap: var(--space-sm) var(--space-md);
  padding-block: var(--space-md);
  border-top: 1px solid var(--content-divider);
}
.role-row:last-child { border-bottom: 1px solid var(--content-divider); }
dt { display: flex; justify-content: space-between; color: var(--content-primary); font-size: var(--font-size-sm); font-weight: var(--font-weight-medium); }
dt span { color: var(--content-tertiary); font-variant-numeric: tabular-nums; }
dd { margin: 0; overflow-wrap: anywhere; }
.example { font-size: var(--font-size-md); }
.role-row:first-child .example { font-size: var(--font-size-ui); font-weight: var(--font-weight-semibold); }
.role-list, .role-list > div { display: grid; gap: var(--space-sm); }
.role-list > div { grid-template-columns: 14rem minmax(0, 1fr); }
code { color: var(--content-body); font-family: var(--font-family-mono); }
@container (max-width: 820px) {
  .role-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .role-list { grid-column: 1 / -1; }
  dt { justify-content: start; gap: var(--space-sm); }
}
@container (max-width: 480px) {
  .role-row, .role-list > div { grid-template-columns: minmax(0, 1fr); }
}
</style>

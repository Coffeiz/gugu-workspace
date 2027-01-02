<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { PathFileEntry } from '@/services/api'

defineProps<{
  entries: readonly PathFileEntry[]
  childrenByPath: ReadonlyMap<string, readonly PathFileEntry[]>
  openPaths: ReadonlySet<string>
  depth: number
}>()
defineSlots<{ default(props: { entry: PathFileEntry; depth: number }): unknown }>()
const { t } = useI18n()
</script>

<template>
  <template v-for="entry in entries" :key="entry.relativePath">
    <slot :entry="entry" :depth="depth" />
    <div v-if="entry.kind === 'directory'" class="path-tree-branch" data-layout-guide data-layout-content
      :data-tree-path="entry.relativePath" :data-layout-key="entry.relativePath"
      :data-layout-open="openPaths.has(entry.relativePath)"
      :inert="!openPaths.has(entry.relativePath)" :style="{ '--path-tree-depth': depth }">
      <span v-if="childrenByPath.get(entry.relativePath)?.length === 0" class="path-tree-empty" data-layout-guide-end>
        {{ t('filesViewUi.emptyFolder') }}
      </span>
      <PathFileTree v-else-if="childrenByPath.has(entry.relativePath)"
        :entries="childrenByPath.get(entry.relativePath) ?? []"
        :children-by-path="childrenByPath" :open-paths="openPaths" :depth="depth + 1">
        <template #default="row"><slot v-bind="row" /></template>
      </PathFileTree>
    </div>
  </template>
</template>

<style scoped>
.path-tree-branch {
  /* 引导线以 16px 文件夹图标的中心为锚点。首层继承列表行的内边距。 */
  --path-tree-row-inset: calc(var(--space-md) + min(1, var(--path-tree-depth)) * (var(--path-tree-nested-inset) - var(--space-md)));
  --tree-guide-anchor: calc(var(--path-tree-row-inset) + 8px + min(45cqi, var(--path-tree-depth) * var(--path-tree-indent)));
  --tree-guide-end-anchor: calc(var(--path-tree-nested-inset) + 8px + min(45cqi, (var(--path-tree-depth) + 1) * var(--path-tree-indent)));
  position: relative;
  display: flex;
  flex-direction: column;
  /* 祖先执行 FLIP 时由祖先裁切内容，已展开的子分支保持自身高度。 */
  flex-shrink: 0;
  /* 树内行距与顶层列表一致（--option-gap），分支不再用负 margin 抵消外层间距：
     外层 gap 是 1px，负 margin 会让文件夹行和第一个子行重叠 1px。 */
  gap: var(--option-gap);
  min-height: 0;
  overflow: hidden;
}
.path-tree-branch > :deep(.list-row) {
  flex: 0 0 auto;
}
/* 收起态必须回到 display: none：分支仍占 .file-list 的 flex 子项时，收起的文件夹
   会让「文件夹行 → 下一行」多出一个 --option-gap（实测 1px → 2px）。 */
.path-tree-branch[data-layout-open="false"]:not([data-runtime-group-animating="true"]) {
  height: 0;
  display: none;
}
.path-tree-empty {
  position: relative;
  display: flex;
  align-items: center;
  min-block-size: 30px;
  padding-inline-start: calc(var(--tree-guide-end-anchor) + 15px);
  color: var(--content-tertiary);
  font-size: var(--font-size-sm);
  line-height: var(--line-height-ui);
}
</style>

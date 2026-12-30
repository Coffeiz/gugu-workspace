<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { calendarSignal, uploadSignal } from '@/services/cache'
import { RESOURCE_REFRESH_EVENTS } from '@/services/resourceRefreshEvents'
import { useLiveStore } from '@/stores/live'
import { accountBoundaryEpoch } from '@/utils/accountBoundary'
import SkeletonBlock from '@/components/common/feedback/skeleton/SkeletonBlock.vue'
import { useDelayedSkeleton } from '@/composables/core/useDelayedSkeleton'
import Icon from '@/components/common/icons/Icon.vue'
import ArtifactFileCard from '../tools/ArtifactFileCard.vue'
import type { ObjectBlock } from './objectBlock'
import { type createObjectPool, useObjectReader, type ObjectData } from './objectData'

const props = defineProps<{ coverAlt?: string; block: ObjectBlock; pool: ReturnType<typeof createObjectPool> }>()
const { t, locale } = useI18n()
const live = useLiveStore()
const read = useObjectReader(props.pool)
const rows = shallowRef<Array<ObjectData | null | undefined>>([])
const kind = computed(() => props.block.refs[0]!.kind)
const isFile = computed(() => kind.value === 'file' || kind.value === 'folder')
const busy = computed(() => rows.value.includes(undefined))
const showSkeleton = useDelayedSkeleton(() => busy.value)
const label = computed(() => t('chatUi.objectCardTypes.' + kind.value))
const icons: Record<string, string> = {
  project: 'navigation.projects', event: 'navigation.calendar', note: 'canvas.note', canvas: 'canvas.graph',
  'scheduled-task': 'admin.alarm', client: 'user.default', sticky: 'canvas.note', skill: 'resource.skill',
}
const detailIcons: Record<string, [string, string]> = {
  event: ['navigation.apps', 'user.default'],
  note: ['status.check-circle', 'action.list'],
  canvas: ['canvas.graph', 'status.info'],
  'scheduled-task': ['action.list', 'admin.time'],
  client: ['admin.mail', 'action.list'],
  sticky: ['canvas.note', 'canvas.graph'],
  skill: ['status.info', 'action.play'],
}
const resources = {
  project:['projects'], event:['calendar','scheduled_tasks'], client:['clients'],
  canvas:['mind'], note:['mind'], sticky:['mind'], skill:['skills'],
  'scheduled-task':['scheduled_tasks'], file:['files','projects'], folder:['files','projects'],
}
const refreshed = shallowRef(0)
watch(kind, (type, _, cleanup) => {
  const event = type === 'skill' ? RESOURCE_REFRESH_EVENTS.skills
    : type === 'scheduled-task' || type === 'event' ? RESOURCE_REFRESH_EVENTS.scheduledTasks : null
  if (!event) return
  const refresh = () => { refreshed.value++ }
  window.addEventListener(event, refresh)
  cleanup(() => window.removeEventListener(event, refresh))
}, { immediate:true })
const version = computed(() => {
  const local = kind.value === 'event' ? calendarSignal.value
    : kind.value === 'file' || kind.value === 'folder' ? uploadSignal.value : 0
  return [accountBoundaryEpoch.value, locale.value, local, refreshed.value,
    ...resources[kind.value].map(k => k + live.rev[k])].join(':')
})
watch([version, () => props.block, accountBoundaryEpoch], ([revision, block, epoch], [, previous, previousEpoch], cleanup) => {
  let active = true
  cleanup(() => { active = false })
  // 同一账号后台刷新时保留已读内容，切换对象或账号时立即清空。
  if (block !== previous || epoch !== previousEpoch) rows.value = block.refs.map(() => undefined)
  block.refs.forEach(async (ref, index) => {
    const data = await read(ref, revision).catch(() => null)
    if (!active) return
    const next = rows.value.slice()
    next[index] = data ?? null
    rows.value = next
  })
}, { immediate:true, flush:'sync' })
</script>

<template>
  <div v-if="coverAlt" class="cover" :aria-busy="busy">
    <ArtifactFileCard v-if="rows[0]?.file" :file="rows[0].file" :cover-alt="coverAlt" />
    <small v-else-if="rows[0] === null">{{ t('mindUi.referenceMissing') }}</small>
    <SkeletonBlock v-else class="cover-placeholder" :class="{ waiting: !showSkeleton }" />
  </div>
  <div v-else class="objects" :class="[block.density,{ files: isFile }]" :aria-busy="busy">
    <template v-for="(item, index) in rows" :key="block.refs[index]!.key">
      <div v-if="item === undefined" class="placeholder" :data-kind="kind" :class="{ waiting: !showSkeleton, entry: !isFile }" aria-hidden="true">
        <span class="placeholder-head">
          <SkeletonBlock class="placeholder-icon" />
          <span class="placeholder-lines">
            <SkeletonBlock class="placeholder-title" />
            <SkeletonBlock v-if="isFile || block.density === 'detail'" class="placeholder-meta" />
          </span>
        </span>
        <SkeletonBlock v-if="!isFile" class="placeholder-facts" />
        <SkeletonBlock v-if="!isFile && block.density === 'detail' && kind === 'project'" class="placeholder-meta" />
      </div>
      <small v-else-if="item === null">{{ t('mindUi.referenceMissing') }}</small>
      <ArtifactFileCard v-else-if="item.file" :file="item.file" />
      <component v-else :is="item.action ? 'button' : 'div'" class="entry chat-smart-object" :type="item.action ? 'button' : undefined"
        :data-smart-kind="item.action?.kind" :data-smart-id="item.action?.id" :data-smart-canvas="item.action?.canvasId">
        <span v-if="block.density === 'detail'" class="entry-header">
          <span class="entry-icon" :class="{ avatar: kind === 'client' }"
            :style="item.project ? { '--entry-color': item.project.color } : undefined">
            <Icon :name="icons[kind]!" :size="19" />
          </span>
          <span class="entry-heading">
            <strong>{{ item.name }}</strong>
            <span>{{ item.lines[0] }}</span>
          </span>
          <span class="entry-kind">{{ label }}<Icon v-if="item.action" name="action.chevron-next" :size="13" /></span>
        </span>
        <span v-else class="identity" :title="item.name"><Icon :name="icons[kind]!" :size="15" /><span>{{ item.name }}</span></span>
        <template v-if="item.project">
          <span class="facts">
            <span v-if="block.density === 'compact'">{{ item.project.stage }}</span>
            <span class="meter"><progress :value="item.project.progress" max="100" :aria-label="item.name"
              :style="{ '--progress-fill-bg': item.project.color }" />{{ item.project.progress }}%</span>
            <span :title="item.project.deadline ?? undefined" :class="{ overdue: item.project.due.overdue, urgent: item.project.due.urgent }">{{ item.project.due.label }}</span>
          </span>
          <span v-if="block.density === 'detail' && item.lines[1]" class="summary"><Icon name="status.check-square" :size="14" /><span>{{ item.lines[1] }}</span></span>
        </template>
        <template v-else>
          <span v-if="block.density === 'compact'" class="facts excerpt" :title="item.lines[0]">{{ item.lines[0] }}</span>
          <template v-else>
            <span v-if="item.lines[1]" class="summary"><Icon :name="detailIcons[kind]![0]" :size="14" /><span>{{ item.lines[1] }}</span></span>
            <span v-if="item.lines[2]" class="extra"><Icon :name="detailIcons[kind]![1]" :size="14" /><span>{{ item.lines[2] }}</span></span>
          </template>
        </template>
      </component>
    </template>
  </div>
</template>

<style scoped>
.objects { display:grid; container-type:inline-size }
.objects .entry { display:grid; gap:var(--space-xs); padding:var(--space-sm); text-align:left; line-height:1.5; font-weight:var(--font-weight-regular); color:var(--content-primary); font-size:var(--font-size-sm); overflow-wrap:anywhere }
.objects .entry {
  position:relative;
  min-inline-size:0;
  transition:background-color var(--hover-motion-control);
}
.detail { gap:var(--space-sm) }
.detail .entry {
  align-content:start;
  padding:var(--space-md);
  gap:var(--space-sm);
  border:1px solid var(--border-default);
}
.entry-header,.entry-kind { display:flex; align-items:center; gap:var(--space-xs) }
.entry-header { gap:var(--space-sm); min-width:0 }
.entry-icon {
  display:grid;
  place-items:center;
  flex:none;
  width:36px;
  height:36px;
  border-radius:var(--radius-xs);
  color:var(--entry-color,var(--action-primary));
  background-color:color-mix(in srgb, currentColor 12%, transparent);
}
.entry-icon.avatar { border-radius:50% }
.entry-heading { display:grid; min-width:0; gap:var(--space-xs) }
.entry-heading strong,.summary > span {
  display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden;
}
.entry:not([data-smart-kind="project"]) .summary > span { -webkit-line-clamp:3 }
.entry-heading > span,.identity > span,.extra > span {
  min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis;
}
.entry-heading strong { font-size:var(--font-size-md); font-weight:var(--font-weight-semibold) }
.entry-heading > span,.entry-kind { font-size:var(--font-size-xs); color:var(--content-secondary) }
.entry-kind { margin-inline-start:auto; flex:none }
.detail .summary,.detail .extra {
  display:grid;
  grid-template-columns:14px minmax(0,1fr);
  align-items:start;
  gap:var(--space-sm);
  font-size:var(--font-size-sm);
}
.detail :is(.summary,.extra) :deep(svg) { margin-top:2px; color:var(--content-secondary) }
.detail .entry-header + .summary { border-top:1px solid var(--content-divider); padding-top:var(--space-sm) }
.compact .entry + .entry::before {
  content:'';
  position:absolute;
  inset:0 var(--space-sm) auto;
  height:1px;
  background:var(--content-divider);
  transition:opacity var(--hover-motion-control);
}
.objects .entry:focus-visible { outline:2px solid var(--border-focus); outline-offset:-2px }
.objects.files { display:flex; flex-wrap:wrap; gap:var(--space-sm) }
.detail .entry { border-radius:var(--radius-sm); background-color:var(--surface-card-solid) }
.objects button.entry { appearance:none; cursor:pointer; width:100%; font-family:inherit }
.compact .entry { isolation:isolate; padding-inline:var(--space-md); border-radius:0 }
.compact button.entry { background:transparent; border:0 }
.compact button.entry::after {
  content:""; position:absolute; inset:0; z-index:-1; pointer-events:none;
  background:var(--settings-popup-hover-bg,var(--surface-soft));
  opacity:0; transition:opacity var(--hover-motion-control);
}
.waiting { visibility:hidden }
.cover-placeholder { block-size:auto; aspect-ratio:30/7; min-block-size:96px }

.placeholder { --skeleton-height:10px; box-sizing:border-box }
.placeholder-head { display:flex; align-items:center; gap:var(--space-sm); min-width:0 }
.placeholder-icon { flex:none; inline-size:36px; block-size:36px; border-radius:var(--radius-xs) }
.placeholder-lines { flex:1; display:grid; gap:var(--space-sm) }
.placeholder-title { inline-size:min(70%, 10em) }
.placeholder-meta { inline-size:min(48%, 7em); block-size:8px }
.placeholder-facts { inline-size:85%; block-size:8px }
.detail .placeholder.entry { min-block-size:100px; align-content:center; gap:var(--space-md) }
.detail .entry.placeholder[data-kind="project"] { min-block-size:calc(100px + 2em) }
.compact .placeholder-head { min-block-size:1.5em; flex:1 }
.compact .placeholder-icon { inline-size:15px; block-size:15px }
.compact .placeholder-facts { inline-size:min(48%, 9em); margin-block:5px }
.files .placeholder { padding:var(--space-sm); min-width:0; border:1px solid var(--border-default); border-radius:var(--radius-sm); background:var(--surface-card-solid) }
.files .placeholder-lines { min-block-size:calc(1.5 * (var(--font-size-md) + var(--font-size-sm)) + var(--space-xs)); align-content:center }
.files .placeholder-icon { inline-size:40px; block-size:40px }
.files .artifact-file, .files .placeholder { flex:1 1 196px; inline-size:auto }
@media (hover:hover) {
  .entry:hover::before, .entry:hover + .entry::before { opacity:0 }
  .compact button.entry:hover::after { opacity:1 }
  .detail button.entry:hover {
    background-color:var(--surface-soft);
  }
}
.identity,.facts,.meter { display:flex; align-items:center; gap:var(--space-sm) }
.identity { min-width:0; font-weight:var(--font-weight-medium) }
.identity :deep(svg) { color:var(--action-primary) }
.facts,.extra { color:var(--content-secondary); font-size:var(--font-size-xs); font-variant-numeric:tabular-nums }
.facts { flex-wrap:wrap; gap:var(--space-xs) var(--space-md) }
.meter { flex:1; min-width:86px; white-space:nowrap }
.meter progress { --progress-track-height:3px; --progress-track-bg:var(--border-default); flex:1; width:0; min-width:40px; margin:0 }
.urgent { color:var(--status-warning) }
.overdue { color:var(--status-danger) }
.compact .excerpt { display:block; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
@container (width < 370px) {
  .compact .placeholder.entry { min-block-size:calc(3em + var(--space-lg)) }
}
@container (min-width:370px) {
  .compact .entry { display:flex; justify-content:space-between; align-items:center }
  .compact .meter { flex:0 0 90px }
  .compact .meter progress { width:52px }
}
</style>

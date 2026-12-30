<template>
  <RouterView />
  <ConfirmDialog />
</template>

<script setup lang="ts">
import ConfirmDialog from '@/components/common/overlays/ConfirmDialog.vue'
</script>

<style>
/* 保留业务配色，沿用公共操作按钮的尺寸。分页图标有独立的正方形尺寸。 */
.admin-main :is(.btn-primary, .btn-confirm, .btn-confirm-del, .btn-ghost, .btn-cancel, .btn-test, .btn-export) {
  min-height: var(--control-height-md);
  padding: 0 var(--space-lg);
  font: var(--font-weight-medium) var(--font-size-ui)/var(--line-height-ui) var(--font-sans);
}
.admin-main :is(.toggle-btn, .action-btn) {
  min-height: var(--control-height-sm);
  padding: 0 var(--space-md);
  font: var(--font-weight-medium) var(--font-size-sm)/var(--line-height-ui) var(--font-sans);
}
.admin-main .filter-input {
  min-height: var(--input-control-height);
  padding-inline: var(--space-md);
  font-size: var(--font-size-ui);
}
/* Admin 页面共享按钮交互：与系统配置页主按钮、次按钮保持一致的淡入淡出反馈。 */
.btn-primary,
.btn-confirm,
.btn-confirm-del {
  transition: background-color var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease),
    border-color var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease),
    color var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease),
    box-shadow var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease),
    opacity var(--motion-hover-control, 150ms) ease,
    filter var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease);
}
.btn-primary:hover:not(:disabled),
.btn-confirm:hover:not(:disabled) {
  filter: brightness(1.1);
}
.btn-ghost,
.toggle-btn,
.btn-cancel,
.btn-test,
.action-btn,
.btn-export,
.page-btn,
.pg-btn {
  transition: background-color var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease),
    border-color var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease),
    color var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease),
    opacity var(--motion-hover-control, 150ms) ease,
    box-shadow var(--motion-hover-control, 150ms) var(--motion-ease-standard, ease);
}

</style>

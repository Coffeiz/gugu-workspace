<template>
  <div class="tool-icons-preview">
    <div class="preview-column">
      <div class="column-title">对齐 &amp; 全部分类图标</div>
      <GuguChatActivityLine indicator="arrow" label="工作了 12s" button />
      <GuguChatActivityLine indicator="arrow" :label="`调用了 ${samples.length} 个工具`" button />
      <GuguChatActivityLine indicator="dots" label="思考中" />
      <div class="tool-sample-list">
        <div v-for="item in samples" :key="item.name" class="tool-sample-row">
          <GuguChatToolRow :tool="item.tool" :expanded="false" />
          <code class="tool-icon-token">{{ toolActivityIcon(item.tool) }}</code>
        </div>
      </div>
    </div>

    <div class="preview-column">
      <div class="column-title">状态着色</div>
      <div class="tool-sample-list">
        <div v-for="item in statusSamples" :key="item.label" class="tool-sample-row">
          <GuguChatToolRow :tool="item.tool" :expanded="false" />
          <code class="tool-icon-token">{{ item.label }}</code>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import GuguChatActivityLine from '@/components/common/gugu-chat/messages/tools/GuguChatActivityLine.vue'
import GuguChatToolRow from '@/components/common/gugu-chat/messages/tools/GuguChatToolRow.vue'
import { toolActivityIcon, type ToolActivityRow } from '@/components/common/gugu-chat/messages/tools/toolActivity'

function makeTool(name: string, label: string, status: ToolActivityRow['toolStatus'] = 'success', durationMs?: number): ToolActivityRow {
  return { id: 1, role: 'tool', text: '', time: '', toolName: name, toolLabelOverride: label, toolStatus: status, toolDurationMs: durationMs }
}

const samples = [
  { name: 'shell', tool: makeTool('shell', '终端 / 命令（shell）', 'success', 262) },
  { name: 'search_tools', tool: makeTool('search_tools', '搜索 / 查找（search_tools）', 'success', 48) },
  { name: 'read_file', tool: makeTool('read_file', '读写文件（read_file）', 'success', 19) },
  { name: 'list_dir', tool: makeTool('list_dir', '目录 / 工作区（list_dir）', 'success', 14) },
  { name: 'view_media', tool: makeTool('view_media', '图片 / 媒体（view_media）', 'success', 120) },
  { name: 'inspect_code', tool: makeTool('inspect_code', '代码 / 源码（inspect_code）', 'success', 35) },
  { name: 'agent_send', tool: makeTool('agent_send', '发送 / 邮件（agent_send）', 'success', 84) },
  { name: 'agent_create', tool: makeTool('agent_create', '协作 / 子智能体（agent_create）', 'success', 310) },
  { name: 'calendar_list', tool: makeTool('calendar_list', '日程 / 提醒（calendar_list）', 'success', 22) },
  { name: 'note_read', tool: makeTool('note_read', '笔记 / 画布（note_read）', 'success', 18) },
  { name: 'use_skill', tool: makeTool('use_skill', '技能（use_skill）', 'success', 12) },
  { name: 'mcp_demo_list', tool: makeTool('mcp_demo_list', 'MCP 工具（mcp_demo_list）', 'success', 95) },
  { name: 'unknown_tool', tool: makeTool('unknown_tool', '兜底图标（unknown_tool）', 'success', 41) },
]

const statusSamples = [
  { label: 'running · --action-primary', tool: makeTool('shell', '正在执行命令', 'running') },
  { label: 'success · --content-secondary', tool: makeTool('read_file', '读取文件成功', 'success', 28) },
  { label: 'error · --status-danger', tool: makeTool('write_file', '写入文件失败', 'error', 15) },
  { label: 'waiting · --status-warning', tool: makeTool('agent_wait', '等待子任务响应', 'waiting') },
  { label: 'skipped · --status-warning', tool: makeTool('delete_item', '已跳过危险操作', 'skipped') },
]
</script>

<style scoped>
.tool-icons-preview {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: var(--space-lg);
}

.preview-column {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  padding: var(--space-md);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-raised);
}

.column-title {
  margin-block-end: var(--space-xs);
  color: var(--content-tertiary);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.tool-sample-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}

.tool-sample-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
}

.tool-icon-token {
  flex: none;
  color: var(--content-tertiary);
  font-family: var(--font-family-mono);
  font-size: var(--font-size-xs);
}
</style>

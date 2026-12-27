import { expect, it } from 'vitest'
import { projectAgentTimelineEvents } from '@gugu/agent/sessions/message-projection'

it.each(['completed', 'partial', 'failed', 'unknown'])('历史生图事件保留 %s 状态，详细输入和结果仍按需读取', status => {
  const [event] = projectAgentTimelineEvents([{ id: 1, displayTimeline: [
    { kind: 'tool', toolName: 'generate_image', toolInput: { prompt: '合成提示词' },
      toolResult: JSON.stringify({ status, error: '合成错误详情' }) },
  ] }])
  expect(event).toMatchObject({ imageGenerationOutcome: status, detailsAvailable: true })
  expect(event).not.toHaveProperty('toolInput')
  expect(event).not.toHaveProperty('toolResult')
})

it('生成附件在历史中保留对应的调用和实际图片尺寸', () => {
  const [event] = projectAgentTimelineEvents([{ id: 2, displayTimeline: [
    { kind: 'assistant', generatedImageToolCallId: 'synthetic-call',
      files: [{ attach_id: 'synthetic-image', ext: 'png', img_width: 1536, img_height: 2048 }] },
  ] }])
  expect(event).toMatchObject({
    generatedImageToolCallId: 'synthetic-call',
    files: [{ attach_id: 'synthetic-image', img_width: 1536, img_height: 2048 }],
  })
})

it('历史查看图片保留尺寸，只有授权路径和附件具备预览标识', () => {
  const image = { mime: 'image/png', width: 100, height: 80 }
  const attach_id = 'a'.repeat(32)
  const events = projectAgentTimelineEvents([{ id: 3, displayTimeline: [
    { attach_id }, { path: '/personal/demo.png' }, { url: 'https://example.test/image.png' },
    { path: '/private/demo.png' }, { path: '/personal/../demo.png' }, { attach_id },
  ].map((toolInput, index) => ({ kind: 'tool', toolName: 'view_media', toolInput,
    toolStatus: index === 5 ? 'error' : 'success', toolResult: JSON.stringify(image) })) }])
  expect(events[0]).toMatchObject({ viewedImage: { attach_id, img_width: 100, img_height: 80 } })
  expect(events[1]).toMatchObject({ viewedImage: { file_path: '/personal/demo.png' } })
  for (const event of events.slice(2, 5)) {
    expect(event).toHaveProperty('viewedImage', { mime: 'image/png', img_width: 100, img_height: 80, ext: 'png' })
  }
  expect(events[5]).not.toHaveProperty('viewedImage')
  for (const event of events) {
    expect(event).not.toHaveProperty('toolInput')
    expect(event).not.toHaveProperty('toolResult')
  }
})

it('历史公网图片只投影有效的缓存附件标识，隐藏原始地址', () => {
  const id = 'ab'.repeat(8)
  const events = projectAgentTimelineEvents([{ id: 4, displayTimeline: [id, '../image'].map(previewAttachId => ({
    kind: 'tool', toolName: 'view_media', toolStatus: 'success', toolInput: { url: 'https://example.test/image' },
    toolResult: JSON.stringify({ mime: 'image/jpeg', width: 1400, height: 394, previewAttachId }),
  })) }])
  expect(events[0]).toMatchObject({ viewedImage: { attach_id: id, ext: 'jpg' } })
  expect(events[1]).not.toHaveProperty('viewedImage.attach_id')
  expect(JSON.stringify(events)).not.toContain('example.test')
})

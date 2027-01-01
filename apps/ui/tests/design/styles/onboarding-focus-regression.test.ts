// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

function load(relativePath: string) {
  return readFileSync(resolve(process.cwd(), 'src/shared/assets/styles', relativePath), 'utf8')
}

const onboarding = load('../../components/onboarding/OnboardingModal.vue')
const onboardingImSetup = load('../../components/onboarding/OnboardingImSetup.vue')
const profileByokPane = load('../../components/common/profile/ProfileByokPane.vue')
const themePreview = load('../../components/onboarding/OnboardingThemePreview.vue')
const surfaces = load('./adoption/surfaces.css')
const fileCard = load('../../components/common/file-browser/FileCard.vue')
const folderCard = load('../../components/common/file-browser/FolderCard.vue')
const forms = load('./adoption/forms.css')

describe('onboarding 与重命名 focus 视觉回归', () => {
  it('语言选中态使用公共卡片底色和高亮描边', () => {
    const start = onboarding.indexOf('.locale-option.selected {')
    const end = onboarding.indexOf('}', start)
    const block = onboarding.slice(start, end)
    expect(block).toContain('background: var(--workspace-card-bg);')
    expect(block).toContain('border-color: var(--border-focus);')
    expect(block).not.toContain('box-shadow:')
    expect(block).not.toContain('background: var(--action-soft);')
    expect(onboarding).toContain('<RiCheckFill />')
    expect(onboarding).not.toContain('status.check-circle')
    expect(onboarding).not.toContain('>✓<')
    expect(onboarding).toContain('line-height: 0;')
    expect(onboarding).toContain('width: var(--icon-size-xs);')
  })

  it('onboarding visual 通过底部遮罩淡出到统一面板背景', () => {
    expect(onboarding).toContain('z-index: 4;')
    // 淡出由 .onboarding-visual::after 的渐变遮罩完成，终色是面板底色。
    const fadeStart = onboarding.indexOf('.onboarding-visual::after {')
    const fadeBlock = onboarding.slice(fadeStart, onboarding.indexOf('}', fadeStart))
    expect(fadeBlock).toContain('linear-gradient(')
    expect(fadeBlock).toContain('to bottom')
    expect(fadeBlock).toContain('var(--panel-bg) 100%')
    expect(onboarding).toContain('class="theme-preview-host"')
    expect(onboarding).toContain('background="var(--panel-bg)"')
    expect(onboarding).toContain('margin-top: -28px;')
    expect(onboarding).toContain('.onboarding-content')
    expect(onboarding).toContain('.onboarding-actions')
    expect(onboarding).not.toContain('background: var(--surface-base);')
    expect(onboarding).not.toContain('.visual-fade')
    expect(onboarding).not.toContain('visual-close')
    expect(onboarding).not.toContain('CloseButton')
  })

  it('内容区和操作区使用随主题变化的明亮面板玻璃 token', () => {
    expect(onboarding).toContain('background: transparent;')
    expect(onboarding).not.toContain('--onboarding-panel-bottom:')
    expect(onboarding).toContain('onboarding-actions app-card-actions')
  })

  it('panel-bg 保留主题 base 作为渐变底色，避免面板退化为纯半透明', () => {
    expect(load('./tokens/components/surfaces.css')).toContain('--panel-bg: var(--modal-card-bg);')
  })

  it('语言卡片与功能卡片复用相同的尺寸节奏，hover 只改变描边', () => {
    const hoverStart = onboarding.indexOf('.locale-option:hover {')
    const hoverEnd = onboarding.indexOf('}', hoverStart)
    const hoverBlock = onboarding.slice(hoverStart, hoverEnd)
    expect(onboarding).toContain('gap: var(--space-md);')
    expect(onboarding).toContain('padding: var(--space-md);')
    expect(onboarding).toContain('border-radius: var(--card-radius);')
    expect(hoverBlock).toContain('border-color: var(--workspace-card-border-hover);')
    expect(hoverBlock).not.toContain('background:')
    expect(hoverBlock).not.toContain('box-shadow:')
  })

  it('功能卡片使用亮色公共底色，语义色只负责图标和描边且不浮动', () => {
    const featureStart = onboarding.indexOf('.feature-option {')
    const featureEnd = onboarding.indexOf('}', featureStart)
    const featureBlock = onboarding.slice(featureStart, featureEnd)
    const hoverStart = onboarding.indexOf('.feature-option:hover {')
    const hoverEnd = onboarding.indexOf('}', hoverStart)
    const hoverBlock = onboarding.slice(hoverStart, hoverEnd)
    expect(featureBlock).toContain('background: var(--workspace-card-bg);')
    expect(featureBlock).not.toContain('--feature-accent')
    expect(onboarding).toContain('background: var(--status-info-bg); color: var(--status-info);')
    expect(onboarding).toContain('background: var(--status-warning-bg); color: var(--status-warning);')
    expect(onboarding).toContain('background: var(--status-success-bg); color: var(--status-success);')
    expect(hoverBlock).not.toContain('transform:')
    expect(hoverBlock).not.toContain('box-shadow:')
  })

  it('主题设置面板使用更明确的公共卡片底色', () => {
    expect(onboarding).toContain('background: var(--workspace-card-bg);')
    expect(onboarding).toContain('border: 1px solid var(--workspace-card-border);')
    expect(onboarding).toContain('box-shadow: var(--workspace-card-shadow);')
  })

  it('完成页摘要卡片复用 onboarding 公共卡片契约', () => {
    // 卡片契约落在列表容器上，行按钮本身透明，由容器统一绘制描边与阴影。
    const containerStart = onboarding.indexOf('.complete-options {')
    const containerBlock = onboarding.slice(containerStart, onboarding.indexOf('}', containerStart))
    expect(containerBlock).toContain('border: 1px solid var(--workspace-card-border);')
    expect(containerBlock).toContain('background: var(--workspace-card-bg);')
    expect(containerBlock).toContain('box-shadow: var(--workspace-card-shadow);')
    const rowStart = onboarding.indexOf('.complete-option-row {')
    const rowBlock = onboarding.slice(rowStart, onboarding.indexOf('}', rowStart))
    expect(rowBlock).toContain('background: transparent;')
  })

  it('onboarding 模型页只展示添加入口与工作区卡片', () => {
    expect(onboarding).toMatch(/<div v-show="step === 'model'" class="content-options onboarding-model-pane">\s*<slot name="model"><ProfileByokPane\b/)
    expect(onboarding).toContain('onboarding')
    expect(profileByokPane).toContain("'profile-byok-pane--onboarding': onboarding")
    expect(profileByokPane).toContain('v-if="!onboarding"')
    expect(surfaces).toContain('background: var(--choice-chip-bg);')
    expect(surfaces).toContain('background: var(--choice-chip-bg-hover);')
    expect(profileByokPane).toContain('gap: var(--space-md); padding: var(--space-md) var(--space-md);')
    expect(profileByokPane).toContain('border-radius: var(--radius-sm);')
    expect(onboarding).toContain('overflow-y: auto;')
    expect(onboarding).toContain('padding-right: var(--space-sm);')
  })

  it('onboarding IM 使用独立平台卡片，不复用个人设置面板', () => {
    expect(onboarding).toMatch(/<div v-show="step === 'im'" class="content-options[^\"]*">\s*<slot name="im"><OnboardingImSetup\s*\/><\/slot>\s*<\/div>/)
    expect(onboarding).toContain('onboarding')
    expect(onboarding).not.toContain('ProfileImPane')
    expect(onboardingImSetup).toContain('connectedPlatforms.value = (result.items || []).map(bot => bot.platform)')
    expect(onboardingImSetup).toContain('defineOptions({ inheritAttrs: false })')
    expect(onboardingImSetup).toContain('class="onboarding-im-setup" v-bind="$attrs"')
    expect(onboardingImSetup).toContain('<BaseModal')
    expect(onboardingImSetup).toContain('ref="connectCanvas"')
      expect(onboardingImSetup).toContain('background="var(--surface-card-solid)"')
      expect(onboardingImSetup).toContain('teleport-to="body"')
      expect(onboardingImSetup).toContain(':show="modalVisible"')
    expect(onboardingImSetup).toContain('.onboarding-im-modal')
    expect(onboardingImSetup).toContain('border-bottom: 1px solid var(--panel-divider);')
      expect(onboardingImSetup).toContain('background: var(--choice-chip-bg);')
      expect(onboardingImSetup).toContain('var(--choice-chip-border-hover)')
      expect(onboardingImSetup).toContain('var(--choice-chip-fg-hover)')
      expect(onboardingImSetup).toContain('<RiQqFill v-else-if=')
      expect(onboardingImSetup).toContain('<RiWechatFill v-else />')
      expect(onboardingImSetup).toContain('<RiChat1Fill v-if=')
  })

  it('主题预览复用真实应用，不再自带 mock 桌面外壳', () => {
    expect(themePreview).toContain('<RealApp')
    expect(themePreview).toContain('preview-only')
    expect(themePreview).not.toContain('preview-topbar')
    // 弹窗内无原生 vibrancy：透出氛围背景的 L0 底色与毛玻璃必须在预览里显式声明。
    expect(themePreview).toContain('--desktop-l0-surface')
    expect(themePreview).toContain('backdrop-filter: blur(24px) saturate(1.25);')
  })

  it('导航按钮不把持久化状态展示成保存中', () => {
    expect(onboarding).not.toContain("saving ? t('onboardingUi.saving')")
    expect(onboarding).toContain(":class=\"{ 'is-busy': saving }\"")
    expect(onboarding).not.toContain(':disabled="saving"')
    expect(onboarding).not.toContain(':disabled="saving ||')
  })

  it('文件和文件夹重命名保持名称行宽度', () => {
    expect(fileCard).toContain('.fc-name:has(.rename-sizer) { overflow: visible; text-overflow: clip; }')
    expect(folderCard).toContain('.fd-name:has(.rename-sizer) { overflow: visible; text-overflow: clip; }')
  })

  it('重命名输入使用共享焦点描边', () => {
    expect(forms).toMatch(/(?:^|\n)[^{}]*\.rename-input-inline[^{}]*:focus[^{}]*\{[^}]*border-color: var\(--input-border-focus\);/)
  })
})

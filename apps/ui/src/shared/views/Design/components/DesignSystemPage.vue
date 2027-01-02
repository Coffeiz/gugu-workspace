<template>
  <div class="design-page">
    <header class="design-hero">
      <div class="hero-copy">
        <div class="hero-title-row"><h1>GUGU DESIGN</h1></div>
        <p>明暗主题共用产品组件和设计令牌。</p>
      </div>
      <ThemeSwitcher :model-value="preference" :palette="palette" @update:model-value="setTheme" @update:palette="setPalette" />
    </header>

    <main class="design-content">
      <div class="theme-matrix" aria-label="主题组合">
        <button
          v-for="choice in themeChoices"
          :key="choice.family + choice.mode"
          class="theme-cell"
          :class="[choice.family + '-' + choice.mode, { active: resolved === choice.mode }]"
          @click="applyTheme(choice)"
        >
          <div class="theme-mini">
            <span class="mini-side"><i/><i/><i/></span>
            <span class="mini-canvas"><i/><i/><i/></span>
          </div>
          <span><strong>{{ choice.label }}</strong><small>{{ choice.note }}</small></span>
        </button>
      </div>

      <section class="design-section palette-section">
        <div class="section-heading">
          <div>
            <span class="section-kicker">PALETTE SYSTEM</span>
            <h2>主题配色色系</h2>
            <p>完整替换页面主色与状态色；点击卡片切换全局配色。</p>
          </div>
          <span class="state-badge">{{ palette.toUpperCase() }}</span>
        </div>
        <div class="palette-gallery" aria-label="主题配色色系">
          <button
            v-for="item in paletteChoices"
            :key="item.value"
            type="button"
            class="palette-gallery-card"
            :class="{ active: palette === item.value }"
            :aria-pressed="palette === item.value"
            @click="setPalette(item.value)"
          >
            <div class="palette-gallery-head">
              <span class="palette-gallery-name">{{ item.label }}</span>
              <span class="palette-gallery-note">{{ item.note }}</span>
            </div>
            <div class="palette-swatches" aria-hidden="true">
              <i v-for="swatch in item.swatches" :key="swatch.label" :style="{ background: swatch.color }" />
            </div>
            <div class="palette-gallery-tokens">
              <span v-for="swatch in item.swatches" :key="swatch.label">{{ swatch.label }}</span>
            </div>
          </button>
        </div>
      </section>

      <section class="design-section product-section">
        <div class="section-heading">
          <div>
            <span class="section-kicker">01 · PRODUCT SAMPLE</span>
            <h2>真实项目页样板</h2>
            <p>切换主题或配色，查看桌面看板和项目卡片的悬停效果。样板使用只读示例数据。</p>
          </div>
          <span class="state-badge">{{ resolved.toUpperCase() }}</span>
        </div>

        <div class="product-frame">
          <RealApp mode="shell" view="projects" :fit="narrowPreview ? 'native' : 'scale'" :fixtures="designFixtures" interactive preview-only />
          <GuguChatFab :fab-z="16" :ripple-active="false" :has-audio-file="false" :spinning-back="false"
            :fab-jumping="false" :audio-playing="false" @click="chatOpen = !chatOpen" />
          <GuguChatMock :open="chatOpen" @close="chatOpen = false" />
        </div>
      </section>

      <section class="design-section">
        <div class="section-heading">
          <div><h2>咕咕流式对话</h2><p>播放本地 SSE 样板。保持贴底可看到中间回复和工具向上收起，摘要逐字出现。结束前向上滚动阅读，过程会保持展开。</p></div>
        </div>
        <GuguChatStreamPreview />
      </section>

      <section id="gugu-ui" class="design-section smart-section">
        <div class="section-heading">
          <div>
            <h2>gugu-ui 智能视图</h2>
            <p>使用咕咕聊天的实际样式渲染。切换示例查看布局，拖动滑块或勾选清单可实时更新结果。</p>
          </div>
        </div>
        <SmartViewGuide />
      </section>

      <section id="image-generation" class="design-section">
        <div class="section-heading">
          <div>
            <h2>生图状态</h2>
            <p>每次调用使用三个邻近色，两种主色的饱和度略有变化，另一个接近中性色。成图淡入前延续同一套配色。</p>
          </div>
        </div>
        <ImageGenerationPreview />
      </section>

      <section id="tool-icons" class="design-section">
        <div class="section-heading">
          <div>
            <h2>工具调用图标与对齐</h2>
            <p>直接使用真实的活动行与工具行组件渲染，统一 16px 图标槽和 --space-xs（4px）间距，含全部 12 类图标、admin.wrench 兜底及运行/成功/失败/等待/跳过状态色。</p>
          </div>
        </div>
        <ToolCallIconsPreview />
      </section>

      <section class="design-section">
        <div class="section-heading"><div><span class="section-kicker">02 · FOUNDATIONS</span><h2>颜色、字体与空间</h2><p>六档字号、三档常用字重、五档内容间距。连续选项使用独立的行距令牌。</p></div></div>
        <div class="subsection first-subsection">
          <div class="subheading"><h3>System color</h3><p>主题切换只重新映射语义，不改组件代码。</p></div>
          <div class="token-grid color-grid">
            <article class="token-card color-card"><div class="color-swatch" style="background:var(--color-accent)" /><div class="token-meta"><strong>Accent</strong><code>--color-accent</code><span>强调 / 主操作前景</span></div></article>
            <article class="token-card color-card"><div class="color-swatch" style="background:var(--color-accent-muted)" /><div class="token-meta"><strong>Muted accent</strong><code>--color-accent-muted</code><span>弱强调 / 选中辅助</span></div></article>
            <article class="token-card color-card"><div class="color-swatch" style="background:var(--action-primary-bg)" /><div class="token-meta"><strong>Action fill</strong><code>--action-primary-bg</code><span>主按钮 / 今日日期底色</span></div></article>
            <article v-for="token in systemColors" :key="token.name" class="token-card color-card"><div class="color-swatch" :style="{ background: `var(${token.name})` }" /><div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code><span>{{ token.note }}</span></div></article>
          </div>
        </div>
        <div class="subsection">
          <div class="subheading"><h3>Project color</h3><p>内容色在明暗主题下保持一致。</p></div>
          <div class="token-grid color-grid compact-colors">
            <article v-for="token in projectColors" :key="token.name" class="token-card color-card"><div class="color-swatch" :style="{ background: `var(${token.name})` }" /><div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code></div></article>
          </div>
        </div>
        <div class="subsection">
          <div class="subheading"><h3>Scrollbar</h3><p>透明轨道、细滑块、安全边距；四个区域都是真实 overflow，可直接拖动。</p></div>
          <div class="scrollbar-token-layout">
            <div class="scrollbar-token-label">颜色</div>
            <div class="token-grid color-grid compact-colors">
              <article v-for="token in scrollbarColors" :key="token.name" class="token-card color-card scrollbar-token-card">
                <div class="color-swatch" :style="{ background: `var(${token.name})` }" />
                <div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code><span>{{ token.note }}</span></div>
              </article>
            </div>
            <div class="scrollbar-token-label scrollbar-style-heading">交互样式 · 4 种</div>
            <div class="scrollbar-demo-grid">
              <article v-for="token in scrollbarStyles" :key="token.name" class="token-card scrollbar-style-card">
                <div class="scrollbar-live-surface" :class="`scrollbar-density-${token.density}`">
                  <span v-for="n in 9" :key="n">Scroll row {{ n }} · {{ token.label }}</span>
                </div>
                <div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code><span>{{ token.note }}</span></div>
              </article>
              <article class="token-card scrollbar-style-card scrollbar-overflow-card">
                <div class="scrollbar-overflow-surface">
                  <div class="scrollbar-overflow-content"><span v-for="n in 9" :key="n">Overflow row {{ n }} · horizontal content preview · safe inset</span></div>
                </div>
                <div class="token-meta"><strong>Overflow X / Y</strong><code>overflow: auto</code><span>横向 + 纵向真实滚动条</span></div>
              </article>
            </div>
          </div>
        </div>
        <div class="subsection">
          <div class="subheading"><h3>Hover motion · 3</h3><p>悬停反馈统一为微交互、控件、卡片主体三档速度。</p></div>
          <div class="motion-token-grid">
            <article v-for="token in hoverMotionTokens" :key="token.name" class="token-card motion-token-card">
              <div class="motion-preview"><span class="motion-preview-dot" :style="{ '--motion-preview-duration': `var(${token.name})` }" /></div>
              <div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code><span>{{ token.value }} · {{ token.note }}</span></div>
            </article>
          </div>
        </div>
        <div class="subsection">
          <div class="subheading"><h3>动效与反馈时长</h3><p>开启减少动态效果后，过渡时长归零，阅读和操作等待时间保留。</p></div>
          <div class="motion-token-grid">
            <article v-for="token in timingTokens" :key="token.name" class="token-card">
              <div class="token-meta">
                <strong>{{ token.label }} · {{ token.value }}</strong>
                <code v-for="name in token.name.split(' / ')" :key="name">{{ name }}</code>
              </div>
            </article>
          </div>
        </div>
        <TypeSpacingGuide />
        <div class="foundation-panel radius-panel">
          <div class="radius-title"><h3>Radius · 5</h3><p>四档几何圆角 + pill</p></div>
          <div class="radius-row"><div v-for="item in radiusScale" :key="item.token" class="radius-item"><span :style="{ borderRadius: `var(${item.token})` }" /><code>{{ item.token }}</code><small>{{ item.value }}</small></div></div>
        </div>
        <SidebarTabsMock />
        <section class="subsection">
          <div class="subheading"><h3>设置分割线</h3><code>--settings-divider-gap</code></div>
          <div class="foundation-panel divider-example">
            <div><strong>账号</strong><small>通过原生客户端管理登录</small></div>
            <div>在侧栏显示额度</div>
            <div><strong>每周额度</strong><small>剩余 79%</small></div>
          </div>
        </section>
        <div class="subsection font-family-section">
          <div class="subheading"><h3>Font families · 4</h3><p>字体族与字号、字重、行高分离；组件只消费角色 token。</p></div>
          <div class="font-family-grid">
            <article v-for="item in fontFamilyTokens" :key="item.token" class="font-family-card">
              <div class="font-family-sample" :style="{ fontFamily: `var(${item.token})` }">{{ item.sample }}</div>
              <div class="font-family-meta"><strong>{{ item.role }}</strong><code>{{ item.token }}</code><span>{{ item.note }}</span></div>
            </article>
          </div>
        </div>
      </section>

      <section class="design-section">
        <div class="section-heading"><div><span class="section-kicker">03 · SEMANTIC TOKENS</span><h2>角色 + 实际使用模板</h2><p>每张卡直接演示它在 Surface / Text / Border / Action / Status 中的真实用法。</p></div></div>
        <div class="semantic-groups">
          <TextHierarchy />
          <article v-for="group in semanticGroups" :key="group.title" class="semantic-group">
            <header><div><h3>{{ group.title }}</h3><p>{{ group.description }}</p></div><span>{{ group.tokens.length }}</span></header>
            <div class="semantic-grid">
              <div v-for="token in group.tokens" :key="token.name" class="token-card semantic-card">
                <div class="semantic-demo">
                  <div v-if="token.demo === 'surface'" class="surface-demo" :style="{ background: `var(${token.name})` }">Surface</div>
                  <div v-else-if="token.demo === 'border'" class="border-demo" :style="{ borderColor: `var(${token.name})` }">Input / Card edge</div>
                  <ActionButton fit variant="primary" v-else-if="token.demo === 'action-foreground'" :style="{ color: `var(${token.name})`, background: 'var(--action-soft)' }">新建项目</ActionButton>
                  <ActionButton fit variant="primary" v-else-if="token.demo === 'action'" :style="{ background: `var(${token.name})` }">新建项目</ActionButton>
                  <ActionButton fit variant="secondary" v-else-if="token.demo === 'secondary'" :style="secondaryDemoStyle(token)">上传文件</ActionButton>
                  <span v-else class="status-demo" :style="{ color: `var(${token.name})`, background: `color-mix(in srgb,var(${token.name}) 14%,transparent)` }"><i :style="{ background: `var(${token.name})` }" />{{ token.usage }}</span>
                </div>
                <div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code><span>{{ token.usage }}</span></div>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section class="design-section">
        <div class="section-heading"><div><span class="section-kicker">04 · ELEVATION</span><h2>真实产品层级</h2><p>Card rest / hover、Popup、GuguChat Window，而不是无语义阴影样片。大卡片 hover 用三层大投影；按钮用独立的小投影档（见 05）。项目卡外投影与通用卡片同档（--elevation-card-outer / -hover-outer，不含 inset——顶部高光由伪元素负责）。</p></div></div>
        <div class="elevation-grid">
          <article class="elevation-case"><div class="mini-project" style="--project-color:var(--project-lilac)"><strong>项目卡 · Rest</strong><span>角色设定 · 2/4</span></div><div class="case-meta"><strong>Card rest</strong><code>--elevation-card</code><span>项目 / 文件卡</span></div></article>
          <article class="elevation-case"><div class="mini-project hover-case" style="--project-color:var(--project-sky)"><strong>项目卡 · Hover</strong><span>画册排版 · 3/4</span></div><div class="case-meta"><strong>Card hover</strong><code>--elevation-card-hover</code><span>大投影：三层，无负 spread；静止与悬停层数一致才能淡入</span></div></article>
          <article class="elevation-case"><div class="mini-popup"><strong>当前阶段</strong><span>✓ 草图确认</span><span>○ 线稿整理</span><ActionButton size="sm" variant="secondary">＋ 添加待办</ActionButton></div><div class="case-meta"><strong>Popup</strong><code>--elevation-popup</code><span>菜单 / 搜索</span></div></article>
          <article class="elevation-case"><div class="mini-chat"><span><BirdIcon :size="15" /></span><div><strong>GuguChat</strong><small>Window level</small></div></div><div class="case-meta"><strong>Window</strong><code>--elevation-window</code><span>聊天 / 浮窗</span></div></article>
        </div>
      </section>

      <section class="design-section">
        <div class="section-heading"><div><span class="section-kicker">05 · CONTROLS</span><h2>控件尺寸与组合</h2><p>使用实际组件检查普通、悬停、选中和禁用状态。示例仅改变本页状态。</p></div></div>
        <ControlGuide />
      </section>

      <section class="design-section">
        <div class="section-heading"><div><span class="section-kicker">06 · COMPONENT CONTRACTS</span><h2>产品对象与组件表面</h2><p>业务组件只引用 Component contract；弹窗、输入、选择胶囊与 Mind 纸面直接消费真实 tokens，切换浅色与深色 时无需页面分支。</p></div></div>
        <div class="component-strip">
          <div v-for="item in contracts" :key="item.name" class="contract-card">
            <span class="contract-icon" :class="{ gugu: item.name === 'Gugu', danger: item.name === 'Danger Action' }"><component :is="item.icon" :size="18" /></span>
            <div><strong>{{ item.name }}</strong><code>{{ item.token }}</code><small>{{ item.note }}</small></div>
            <ActionButton v-if="item.name === 'Danger Action'" fit size="sm" variant="danger">删除</ActionButton>
          </div>
        </div>

        <div class="contracts-detail">
          <div class="preview-grid surface-grid">
            <article class="preview-card">
              <div class="preview-stage panel-stage">
                <div class="panel-preview"><strong>Panel glass</strong><span>导航 / 双栏弹窗侧栏</span></div>
              </div>
              <div class="meta"><strong>Panel surface</strong><code>--panel-glass-*</code><span>panel-left / 毛玻璃侧栏</span></div>
            </article>
            <article class="preview-card">
              <div class="preview-stage modal-stage">
                <div class="modal-preview"><strong>Modal card</strong><span>统一描边、高光与窗口层级阴影</span></div>
              </div>
              <div class="meta"><strong>Modal surface</strong><code>--modal-card-*</code><span>BaseModal / 二次确认</span></div>
            </article>
            <article class="preview-card">
              <div class="preview-stage input-stage"><input class="form-input" aria-label="输入框示例" value="暗色输入框也消费同一角色" /></div>
              <div class="meta"><strong>Input</strong><code>--input-*</code><span>背景 / 边框 / focus / placeholder</span></div>
            </article>
          </div>

          <div class="subhead"><div><h3>Resizable textarea</h3><p>对比内容未溢出和出现内部滚动条时，缩放柄保持同一令牌样式。</p></div><code>.control-resizable · --control-resizer-bg</code></div>
          <article class="preview-card resize-textarea-preview">
            <div class="preview-stage resize-textarea-stage">
              <div class="resize-textarea-demo-grid">
                <div class="resize-textarea-case"><span>内容未溢出</span>
                  <textarea class="form-input control-resizable resize-textarea-sample" rows="3" aria-label="内容未溢出的可调整大小输入框">拖动右下角调整输入框高度</textarea>
                </div>
                <div class="resize-textarea-case"><span>内容超出可视区</span>
                  <textarea class="form-input control-resizable resize-textarea-sample" rows="3" aria-label="内容溢出的可调整大小输入框">第一行内容
第二行内容
第三行内容
第四行内容
第五行内容
第六行内容
第七行内容</textarea>
                </div>
              </div>
            </div>
            <div class="meta"><strong>Resize handle</strong><code>adoption/forms.css → --control-resizer-bg</code><span>滚动条角落使用输入框表面令牌；页面只组合公共类，不覆盖缩放柄样式。</span></div>
          </article>

          <div class="subhead"><div><h3>Confirm dialog</h3><p>破坏性操作统一使用 Promise 确认服务；危险态、按钮与说明消费同一套组件 token。</p></div><code>--confirm-dialog-*</code></div>
          <div class="confirm-preview preview-card">
            <div class="confirm-preview-stage">
              <div class="confirm-preview-copy"><strong>统一二次确认</strong><span>点击预览真实 ConfirmDialog，不使用浏览器原生 confirm。</span></div>
              <ActionButton fit variant="primary" type="button" @click="openConfirmPreview">预览确认弹窗</ActionButton>
            </div>
            <div class="meta"><strong>Confirm dialog</strong><code>ConfirmDialog.vue</code><span>普通确认 / 警告 / 危险删除</span></div>
          </div>

          <div class="subhead"><div><h3>Inline rename input</h3><p>文件卡与工作区重命名共用的小尺寸输入框契约。</p></div><code>--rename-input-*</code></div>
          <div class="rename-token-preview preview-card">
            <span class="rename-sizer"><span class="rename-ghost">参考素材</span><input class="rename-input-inline" value="参考素材" aria-label="重命名输入框示例" /></span>
          </div>
          <div class="token-grid compact-colors rename-token-grid">
            <article v-for="token in renameInputTokens" :key="token.name" class="token-card color-card">
              <div class="rename-token-swatch" :style="{ background: token.demo === 'surface' ? `var(${token.name})` : 'var(--surface-soft)' }">
                <span v-if="token.demo === 'radius'" :style="{ borderRadius: `var(${token.name})` }" />
                <span v-else-if="token.demo === 'size'" :style="{ width: `var(${token.name})`, height: '8px' }" />
                <code v-else>{{ token.value }}</code>
              </div>
              <div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code><span>{{ token.note }}</span></div>
            </article>
          </div>

          <div class="subhead"><div><h3>Progress bar</h3><p>紧凑、无描边的进度轨道；回收站任务和音乐播放器共用同一组样式令牌。</p></div><code>--progress-*</code></div>
          <div class="progress-token-preview preview-card">
            <div class="progress-token-sample" role="progressbar" aria-label="进度条样式示例" aria-valuenow="68" aria-valuemin="0" aria-valuemax="100">
              <div class="progress-token-track"><span /></div>
              <small>68%</small>
            </div>
          </div>
          <div class="token-grid compact-colors rename-token-grid">
            <article v-for="token in progressTokens" :key="token.name" class="token-card color-card">
              <div class="progress-token-swatch">
                <span :style="{
                  width: token.demo === 'height' ? '64px' : '80px',
                  height: token.demo === 'height' ? 'var(--progress-track-height)' : '10px',
                  borderRadius: 'var(--progress-track-radius)',
                  background: token.demo === 'track' ? 'var(--progress-track-bg)' : token.demo === 'fill' ? 'var(--progress-fill-bg)' : 'var(--action-primary)',
                }" />
              </div>
              <div class="token-meta"><strong>{{ token.label }}</strong><code>{{ token.name }}</code><span>{{ token.note }}</span></div>
            </article>
          </div>

          <div class="subhead"><div><h3>Mind note palette</h3><p>与项目共用七色，便签底色随主题调整。</p></div><code>--note-paper-*</code></div>
          <div class="note-grid">
            <article v-for="note in notes" :key="note.label" class="preview-card note-token">
              <div class="note-swatch" :style="{ background: note.background }"><strong>{{ note.label }}</strong><span>便签正文示例</span></div>
              <div class="meta"><code>{{ note.token }}</code><span>{{ note.note }}</span></div>
            </article>
          </div>
        </div>
      </section>

      <section class="design-section index-section">
        <div class="section-heading"><div><span class="section-kicker">07 · TOKEN INDEX</span><h2>统一索引卡</h2><p>与颜色卡、Semantic 卡使用同一套表面和文字规则。</p></div></div>
        <div class="index-groups"><article v-for="group in tokenIndex" :key="group.title" class="index-group"><header><h3>{{ group.title }}</h3><span>{{ group.items.length }}</span></header><div class="index-grid"><div v-for="item in group.items" :key="item" class="token-card index-card"><code>{{ item }}</code><span class="index-dot" :style="indexDotStyle(item)" /></div></div></article></div>
      </section>
    </main>
  </div>
</template>

<script setup lang="ts">
import TypeSpacingGuide from './TypeSpacingGuide.vue'
import SidebarTabsMock from './SidebarTabsMock.vue'
import { NOTE_COLOR_OPTIONS } from '@/utils/projectColors'
import { h, onMounted, onUnmounted, ref } from 'vue'
import { feedbackTiming } from '@/config/feedbackTiming'
import { PhBrowser, PhSidebarSimple, PhStack, PhTrash } from '@phosphor-icons/vue'
import { useTheme, type ThemePalette } from '@/composables/core/useTheme'
import { textRoles } from '../data/tokenCatalog'
import TextHierarchy from './TextHierarchy.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'
import RealApp from '@gugu/demo/RealApp'
import { createProjectFixture } from '@gugu/demo/projectFixtures'
import { createPathFileFixture } from '@gugu/demo/pathFileFixtures'
import { createCalendarFixture, mindAccess, scheduleAccess } from '@gugu/demo/workspaceFixtures'

const designFixtures = {
  projects: createProjectFixture,
  pathFiles: createPathFileFixture,
  calendar: createCalendarFixture,
  mind: mindAccess,
  schedule: scheduleAccess,
}
import GuguChatFab from '@/components/common/chat/window/GuguChatFab.vue'
import GuguChatMock from './GuguChatMock.vue'
import SmartViewGuide from './SmartViewGuide.vue'
import GuguChatStreamPreview from './GuguChatStreamPreview.vue'
import ImageGenerationPreview from './ImageGenerationPreview.vue'
import ToolCallIconsPreview from './ToolCallIconsPreview.vue'
import { confirmDialog } from '@/composables/core/useConfirmDialog'
import ControlGuide from './ControlGuide.vue'
import ActionButton from '@/components/common/controls/ActionButton.vue'

const { preference, resolved, palette, setTheme, setPalette } = useTheme(async () => {})
onMounted(() => {
  // 设计页异步挂载时，浏览器首次查找锚点可能早于示例渲染。
  const section = document.getElementById(location.hash.slice(1))
  if (section?.matches('.design-page .design-section')) section.scrollIntoView()
})
const narrowScreen = window.matchMedia('(max-width: 760px)')
const narrowPreview = ref(narrowScreen.matches)
function updatePreviewSize() { narrowPreview.value = narrowScreen.matches }
narrowScreen.addEventListener('change', updatePreviewSize)
onUnmounted(() => narrowScreen.removeEventListener('change', updatePreviewSize))
const chatOpen = ref(false)
async function openConfirmPreview() {
  await confirmDialog({
    title: '删除项目',
    message: '项目中的内容将一并删除，此操作不可恢复。',
    tone: 'danger',
    confirmText: '删除',
  })
}
const themeChoices = [
  { family:'mono', mode:'light', label:'Mono Light', note:'浅色实体表面' },
  { family:'mono', mode:'dark', label:'Mono Dark', note:'低拟态实体表面' },
] as const
function applyTheme(choice: typeof themeChoices[number]) { setTheme(choice.mode) }
const paletteChoices: Array<{ value: ThemePalette; label: string; note: string; swatches: Array<{ label: string; color: string }> }> = [
  { value: 'neutral', label: 'Ink', note: '黑白冷灰', swatches: [
    { label: 'Primary', color: '#3f4146' }, { label: 'Surface', color: '#f0f1f3' }, { label: 'Success', color: '#71877c' }, { label: 'Danger', color: '#a16d70' },
  ] },
  { value: 'cafe', label: 'Cafe', note: '原版咖啡棕', swatches: [
    { label: 'Primary', color: '#715653' }, { label: 'Surface', color: '#f2edef' }, { label: 'Success', color: '#5e8877' }, { label: 'Danger', color: '#a65d60' },
  ] },
  { value: 'red', label: 'Terra', note: '低饱和陶红', swatches: [
    { label: 'Primary', color: '#a66e73' }, { label: 'Surface', color: '#f5eeee' }, { label: 'Success', color: '#778a7d' }, { label: 'Danger', color: '#a66e73' },
  ] },
  { value: 'blue', label: 'Harbor', note: '低饱和雾蓝', swatches: [
    { label: 'Primary', color: '#65789a' }, { label: 'Surface', color: '#edf0f5' }, { label: 'Success', color: '#718a7f' }, { label: 'Danger', color: '#a77578' },
  ] },
  { value: 'green', label: 'Grove', note: '低饱和苔绿', swatches: [
    { label: 'Primary', color: '#718a7e' }, { label: 'Surface', color: '#edf2ef' }, { label: 'Success', color: '#718a7e' }, { label: 'Danger', color: '#a77578' },
  ] },
]

const BirdIcon = (props: { size?: number }) => h('svg', { width:props.size ?? 18,height:props.size ?? 18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round' }, [
  h('path',{d:'M16 7h.01'}),h('path',{d:'M3.4 18H12a8 8 0 0 0 8-8V7a4 4 0 0 0-7.28-2.3L2 20'}),h('path',{d:'M20 7l2 .5-2 .5'}),h('path',{d:'M10 18v3'}),h('path',{d:'M14 17.75V21'}),
])

const systemColors = [
  ['Primary','--color-primary','主操作 / 品牌动作'],['Text','--color-text','主要内容'],['Muted','--color-muted','次级内容'],['Surface','--color-surface','实体表面'],['Line','--color-line','控件 / 分隔'],['Success','--color-success','完成 / 在线'],['Warning','--color-warning','临期 / 休息'],['Danger','--color-danger','错误 / 删除'],['Info','--color-info','信息提示'],
].map(([label,name,note])=>({label,name,note}))
const projectColors = [['Lilac','--project-lilac'],['Rose','--project-rose'],['Sky','--project-sky'],['Leaf','--project-leaf'],['Sand','--project-sand'],['Coral','--project-coral'],['Blue','--project-blue'],['Mauve','--project-mauve']].map(([label,name])=>({label,name}))
const scrollbarColors = [
  { label: 'Track', name: '--scrollbar-track', note: '滚动轨道', kind: 'color' },
  { label: 'Thumb', name: '--scrollbar-thumb', note: '静止滑块', kind: 'color' },
  { label: 'Thumb hover', name: '--scrollbar-thumb-hover', note: '悬停滑块', kind: 'color' },
]
const scrollbarStyles = [
  { label: 'Default', name: '--scrollbar-size-default', note: '页面 / 普通容器', kind: 'size', density: 'default' },
  { label: 'Compact', name: '--scrollbar-size-compact', note: '紧凑列表', kind: 'size', density: 'compact' },
  { label: 'Editor', name: '--scrollbar-size-editor', note: '编辑器', kind: 'size', density: 'editor' },
]
const hoverMotionTokens = [
  { label: 'Micro', name: '--motion-hover-micro', value: '120ms', note: '连接点 / 箭头 / 轻量状态' },
  { label: 'Control', name: '--motion-hover-control', value: '150ms', note: '按钮 / 输入框 / 附加交互' },
  { label: 'Card', name: '--motion-hover-card', value: '250ms', note: '卡片抬起 / 阴影 / 高光' },
]
const timingTokens = [
  { name: '--popup-enter-duration / --popup-leave-duration', label: '浮层进出', value: '150ms / 120ms' },
  { name: '--modal-enter-duration / --modal-leave-duration', label: '弹窗进出', value: '240ms / 180ms' },
  { name: '--toast-motion-duration', label: '轻提示进出', value: '200ms' },
  { name: '--motion-slow', label: '慢速过渡', value: '340ms' },
  { name: '--motion-media-crossfade', label: '媒体交叉淡化', value: '1000ms' },
  { name: 'feedbackTiming.toast', label: '轻提示停留', value: feedbackTiming.toast + 'ms' },
  { name: 'feedbackTiming.copy', label: '复制反馈停留', value: feedbackTiming.copy + 'ms' },
  { name: 'feedbackTiming.menuClose', label: '移出菜单后等待', value: feedbackTiming.menuClose + 'ms' },
]
const fontFamilyTokens = [
  { role:'Body', token:'--font-family-body', sample:'咕咕正在整理今天的项目进度。', note:'正文 / 项目卡 / 聊天气泡' },
  { role:'UI', token:'--font-family-ui', sample:'新建项目 · 上传文件 · 保存', note:'导航 / 按钮 / 表单控件' },
  { role:'Heading', token:'--font-family-heading', sample:'Design Tokens', note:'页面标题 / 区块标题' },
  { role:'Mono', token:'--font-family-mono', sample:'GET /api/v1/projects 200', note:'代码 / 日志 / 路径' },
]
const radiusScale = [['--radius-xs','10px'],['--radius-sm','14px'],['--radius-md','20px · 桌面 L2'],['--radius-lg','28px'],['--radius-pill','pill']].map(([token,value])=>({token,value}))
const semanticGroups = [
  {title:'Surface',description:'页面、面板、浮层。',tokens:[{label:'Page',name:'--surface-page',usage:'App 背景',demo:'surface'},{label:'Sidebar',name:'--surface-sidebar',usage:'侧栏',demo:'surface'},{label:'Raised',name:'--surface-raised',usage:'控件 / 气泡',demo:'surface'},{label:'Floating',name:'--surface-floating',usage:'Popup / Window',demo:'surface'}]},
  {title:'Border',description:'边框表达层级与焦点。',tokens:[{label:'Subtle',name:'--border-subtle',usage:'分隔 / 内层边',demo:'border'},{label:'Default',name:'--border-default',usage:'控件边缘',demo:'border'},{label:'Strong',name:'--border-strong',usage:'Glass / Popup',demo:'border'},{label:'Focus',name:'--border-focus',usage:'键盘焦点',demo:'border'}]},
  {title:'Action',description:'Iris 只承担动作。',tokens:[{label:'Primary',name:'--action-primary',usage:'主操作强调前景',demo:'action-foreground'},{label:'Fill',name:'--action-primary-bg',usage:'主按钮 / 今日日期底色',demo:'action'},{label:'Hover',name:'--action-primary-bg-hover',usage:'主按钮悬停底色',demo:'action'},{label:'Primary fg',name:'--action-primary-fg',usage:'主按钮文字（随填充明暗反转）',demo:'action-foreground'},{label:'Primary border',name:'--action-primary-border',usage:'主按钮描边（比填充更深）',demo:'border'},{label:'Secondary',name:'--action-secondary-bg',usage:'次要按钮背景',demo:'secondary'},{label:'Secondary hover',name:'--action-secondary-bg-hover',usage:'次要按钮 hover',demo:'secondary'},{label:'Secondary border',name:'--action-secondary-border',usage:'次要按钮边框',demo:'secondary'},{label:'Secondary fg',name:'--action-secondary-fg',usage:'次要按钮前景',demo:'secondary'},{label:'Selection',name:'--selection-bg',usage:'选中背景',demo:'surface'}]},
  {title:'Status',description:'状态色不参与环境装饰。',tokens:[{label:'Success',name:'--status-success',usage:'在线 / 完成',demo:'status'},{label:'Warning',name:'--status-warning',usage:'临期 / 休息',demo:'status'},{label:'Danger',name:'--status-danger',usage:'错误 / 删除',demo:'status'},{label:'Info',name:'--status-info',usage:'信息提示',demo:'status'}]},
]
const contracts = [
  {name:'Sidebar',token:'--sidebar-*',note:'导航 / 用户卡',icon:PhSidebarSimple},
  {name:'Topbar',token:'--topbar-*',note:'静态半透明 tint',icon:PhBrowser},
  {name:'Project Card',token:'--project-card-*',note:'真实项目色与动画',icon:PhStack},
  {name:'Gugu',token:'--gugu-*',note:'FAB / Chat',icon:BirdIcon},
  {name:'Danger Action',token:'--status-danger',note:'删除 / 清空 / 注销',icon:PhTrash},
  {name:'Confirm Dialog',token:'--confirm-dialog-*',note:'统一二次确认',icon:PhTrash},
]
const tokenIndex = [
  {title:'Foundations',items:['--control-height-xs','--control-height-sm','--control-height-md','--control-height-lg','--font-family-body','--font-family-ui','--font-family-heading','--font-family-mono','--font-size-xs','--font-size-sm','--font-size-ui','--font-size-md','--font-size-lg','--font-size-xl','--font-weight-regular','--font-weight-medium','--font-weight-semibold','--font-weight-bold','--line-height-tight','--line-height-ui','--line-height-body','--option-gap','--page-panel-gap','--space-xs','--space-sm','--space-md','--space-lg','--space-xl','--radius-xs','--radius-sm','--radius-md','--radius-lg','--radius-pill','--scrollbar-size-default','--scrollbar-size-compact','--scrollbar-size-editor','--scrollbar-safe-inset']},
  {title:'Semantic',items:['--color-primary','--color-accent','--color-accent-muted','--action-primary-bg','--action-primary-fg','--action-primary-border','--action-secondary-bg','--action-secondary-border','--action-secondary-fg','--surface-hover-tint','--color-text','--color-muted','--color-surface','--surface-floating',...textRoles.map(role => role.variable),'--border-subtle','--status-success','--elevation-popup','--elevation-card-outer','--elevation-card-hover-outer']},
  {title:'Components',items:['--button-shadow-rest','--button-shadow-hover','--sidebar-item-active','--topbar-bg','--control-resizer-bg','--progress-track-height','--progress-track-radius','--progress-track-bg','--progress-fill-bg','--confirm-dialog-width','--confirm-dialog-bg','--confirm-dialog-padding','--confirm-dialog-icon-fg','--confirm-dialog-confirm-bg','--confirm-dialog-danger-confirm-bg','--danger-button-fg','--danger-button-bg','--danger-button-bg-hover','--danger-button-border','--danger-button-border-hover','--motion-hover-micro','--motion-hover-control','--motion-hover-card','--card-motion','--card-overlay-motion','--calendar-grid-line','--calendar-weekend-bg','--calendar-today-date-bg','--scrollbar-track','--scrollbar-thumb','--scrollbar-thumb-hover','--scrollbar-overlay-right-offset','--scrollbar-column-right-offset','--scrollbar-overlay-z-index','--scrollbar-overlay-modal-z-index','--scrollbar-overlay-transition','--scrollbar-overlay-track-inset','--project-card-shadow','--project-card-motion','--gugu-chat-bg','--gugu-chat-sidebar-bg','--gugu-fab-bg']},
]
function indexDotStyle(token:string){return /color|surface|content|border|action|status|danger|bg|active|calendar/.test(token)?{background:`var(${token})`}:{background:'var(--action-primary)'}}
/* 次要按钮样板：按 token 角色决定把当前 token 映射到背景 / 边框 / 前景，其余属性用配套 token。 */
function secondaryDemoStyle(token:{name:string}){
  const name = token.name
  const base = { background:'var(--action-secondary-bg)', borderColor:'var(--action-secondary-border)', color:'var(--action-secondary-fg)' }
  if (name === '--action-secondary-bg-hover') return { ...base, background:`var(${name})`, borderColor:'var(--action-secondary-border-hover)' }
  if (name.includes('bg')) return { ...base, background:`var(${name})` }
  if (name.includes('border')) return { ...base, borderColor:`var(${name})` }
  if (name.includes('fg')) return { ...base, color:`var(${name})` }
  return base
}
const renameInputTokens = [
  { label:'Height', name:'--rename-input-height', value:'20px', note:'标题/文件名内联编辑高度', demo:'size' },
  { label:'Padding', name:'--rename-input-padding', value:'0 4px', note:'紧凑文字内边距', demo:'surface' },
  { label:'Radius', name:'--rename-input-radius', value:'4px', note:'小输入框圆角', demo:'radius' },
  { label:'Background', name:'--rename-input-bg', value:'var(--input-bg)', note:'主题输入框底色', demo:'surface' },
  { label:'Border', name:'--rename-input-border', value:'var(--input-border)', note:'主题输入框边框', demo:'surface' },
  { label:'Foreground', name:'--rename-input-fg', value:'var(--input-fg)', note:'主题输入框文字', demo:'surface' },
]
const progressTokens = [
  { label:'Track height', name:'--progress-track-height', note:'紧凑进度轨道高度', demo:'height' },
  { label:'Track radius', name:'--progress-track-radius', note:'轨道与填充的圆角', demo:'radius' },
  { label:'Track background', name:'--progress-track-bg', note:'主色 14% 透明度，无描边', demo:'track' },
  { label:'Fill background', name:'--progress-fill-bg', note:'已完成进度的主色填充', demo:'fill' },
]

const notes = NOTE_COLOR_OPTIONS.map(option => ({
  label: option.key,
  token: option.color,
  note: '主题便签底色',
  background: `color-mix(in srgb, ${option.background} 15%, var(--surface-card-solid))`,
}))
</script>

<style scoped>
.motion-token-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--design-grid-gap)}.motion-token-card{overflow:hidden}.motion-preview{height:76px;display:flex;align-items:center;padding:0 var(--space-lg);border-bottom:1px solid var(--content-divider);background:var(--surface-soft)}.motion-preview-dot{width:22px;height:22px;border-radius:var(--radius-pill);background:var(--action-primary);box-shadow:0 3px 10px color-mix(in srgb,var(--action-primary) 28%,transparent);transition:transform var(--motion-preview-duration) var(--motion-ease-emphasis)}.motion-token-card:hover .motion-preview-dot{transform:translateX(calc(100% + 120px))}.design-page{min-height:100vh;background:var(--surface-page);color:var(--content-primary);font-family:var(--font-sans);font-synthesis:none;-webkit-font-smoothing:antialiased}
/* 固定标题栏覆盖滚动内容，单独启用主题玻璃；不改变常驻内容卡的无 blur 契约。 */
.design-hero{position:sticky;top:0;z-index:50;min-height:58px;display:flex;align-items:center;gap:var(--space-xl);padding:var(--space-sm) clamp(var(--space-lg),4vw,56px);background:color-mix(in srgb,var(--surface-glass) 78%,transparent);border-bottom:1px solid var(--content-divider);backdrop-filter:var(--chrome-glass-blur);-webkit-backdrop-filter:var(--chrome-glass-blur)}
.hero-copy{min-width:0;max-width:760px}.hero-title-row{display:flex;align-items:baseline;gap:var(--space-sm)}.section-kicker{color:var(--content-tertiary);font-size:var(--font-size-xs);font-weight:var(--font-weight-medium);letter-spacing:var(--tracking-label)}.hero-copy h1{margin:0;padding-block:2px;font-size:var(--font-size-xl);line-height:var(--line-height-tight)}.hero-copy p{margin-top:var(--space-xs);color:var(--content-secondary);font-size:var(--font-size-xs);line-height:var(--line-height-ui);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.design-content{width:min(1440px,100%);margin:0 auto;padding:var(--space-xl) clamp(var(--space-lg),4vw,56px) 72px}
.theme-matrix{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--space-sm);margin-bottom:var(--space-xl)}
.palette-section{margin-bottom:var(--design-section-gap)}.palette-gallery{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:var(--design-grid-gap)}.palette-gallery-card{display:flex;flex-direction:column;gap:var(--space-md);min-width:0;padding:var(--space-lg);text-align:left;color:var(--content-primary);background:var(--design-card-bg);border:1px solid var(--design-card-border);border-radius:var(--design-card-radius);box-shadow:var(--elevation-card);cursor:pointer;transition:background var(--motion-hover-control),border-color var(--motion-hover-control),box-shadow var(--motion-hover-control),transform var(--motion-hover-control)}.palette-gallery-card:hover{background:var(--surface-raised);border-color:var(--border-hover);box-shadow:var(--elevation-card-hover);transform:translateY(-1px)}.palette-gallery-card.active{border-color:var(--border-focus)}.palette-gallery-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--space-sm)}.palette-gallery-name{font-weight:var(--font-weight-medium)}.palette-gallery-note{color:var(--content-tertiary);font-size:var(--font-size-xs)}.palette-swatches{display:grid;grid-template-columns:repeat(4,1fr);gap:var(--space-xs);height:36px}.palette-swatches i{display:block;border-radius:var(--radius-compact);box-shadow:inset 0 1px 0 rgba(255,255,255,.28),inset 0 -1px 0 rgba(0,0,0,.08)}.palette-gallery-tokens{display:flex;justify-content:space-between;color:var(--content-tertiary);font-size:var(--font-size-xs)}
.theme-cell{min-width:0;padding:var(--space-sm);display:flex;align-items:center;gap:var(--space-sm);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);color:var(--content-secondary);background:var(--surface-base);box-shadow:var(--elevation-card);font-family:var(--font-sans);text-align:left;cursor:pointer;transition:transform .18s var(--ease-standard),box-shadow .18s var(--ease-standard),outline-color .18s ease}
.theme-cell:hover{transform:translateY(-1px);box-shadow:var(--elevation-card-hover)}.theme-cell.active{outline:2px solid var(--border-focus);outline-offset:-2px}.theme-cell>span:last-child{min-width:0;display:flex;flex-direction:column}.theme-cell strong{font-size:var(--font-size-sm);color:var(--content-primary)}.theme-cell small{margin-top:var(--space-xs);font-size:var(--font-size-xs);color:var(--content-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.theme-mini{width:72px;height:42px;flex-shrink:0;display:grid;grid-template-columns:20px 1fr;overflow:hidden;border:1px solid rgba(100,100,120,.12);border-radius:var(--radius-xs);background:var(--preview-bg)}.mini-side{padding:5px 3px;display:flex;flex-direction:column;gap:var(--space-xs);background:var(--preview-side)}.mini-side i{height:3px;border-radius:var(--radius-pill);background:var(--preview-line)}.mini-canvas{padding:6px;display:flex;flex-direction:column;gap:var(--space-xs)}.mini-canvas i{height:7px;border:1px solid var(--preview-border);border-radius:4px;background:var(--preview-card)}
.mono-light{--preview-bg:linear-gradient(180deg,#f5f3f6,#eeecf0);--preview-side:#f8f6f9;--preview-card:#fbfafc;--preview-line:#7067a5;--preview-border:rgba(42,35,49,.09)}
.mono-dark{--preview-bg:linear-gradient(180deg,#1c1921,#17151b);--preview-side:#201d25;--preview-card:#24212a;--preview-line:#a49acb;--preview-border:rgba(255,255,255,.08)}
.design-section{position:relative;margin-bottom:var(--design-section-gap);padding:var(--space-xl);background:var(--design-section-bg);border:1px solid var(--design-section-border);border-radius:var(--design-section-radius);box-shadow:var(--design-section-shadow),inset 0 1px 0 var(--design-section-highlight)}
.product-section{padding:0;background:transparent;border:0;border-radius:0;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}
:global(html[data-family='mono']) .design-section:not(.product-section){background:var(--surface-base);border-color:var(--border-subtle);box-shadow:var(--elevation-card);backdrop-filter:none;-webkit-backdrop-filter:none}
.section-heading{display:flex;align-items:flex-end;justify-content:space-between;gap:var(--space-xl);margin-bottom:var(--space-lg)}.section-heading h2{color:var(--content-heading);margin-top:var(--space-xs);font-size:var(--font-size-lg);font-weight:var(--font-weight-semibold)}.section-heading p{max-width:820px;margin-top:var(--space-xs);color:var(--content-secondary);font-size:var(--font-size-sm);line-height:var(--line-height-body)}.state-badge{padding:var(--space-xs) var(--space-sm);border:1px solid var(--border-subtle);border-radius:var(--radius-pill);color:var(--selection-fg);background:var(--selection-bg);font-size:var(--font-size-xs);font-weight:var(--font-weight-medium)}
.smart-section { scroll-margin-top: 84px; }
.product-frame{position:relative;isolation:isolate;aspect-ratio:16/10;overflow:hidden;border:1px solid var(--border-default);border-radius:var(--radius-md);background:var(--surface-card-solid);box-shadow:var(--elevation-popup)}
.product-frame :deep(.ai-fab-shell){position:absolute}
.subsection{margin-top:var(--space-xl)}.first-subsection{margin-top:0}.subheading,.radius-title{display:flex;align-items:baseline;gap:var(--space-md);margin-bottom:var(--space-md)}.subheading h3,.radius-title h3{font-size:var(--font-size-md);line-height:var(--line-height-ui)}.subheading p,.radius-title p{font-size:var(--font-size-xs);line-height:var(--line-height-body);color:var(--content-tertiary)}.token-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--design-grid-gap)}.token-card{min-width:0;border:1px solid var(--design-card-border);border-radius:var(--design-card-radius);background:var(--design-card-bg);box-shadow:var(--elevation-card)}.color-card{overflow:hidden}.color-swatch{height:76px;border-bottom:1px solid var(--content-divider)}.compact-colors .color-swatch{height:56px}.token-meta{padding:var(--space-md);display:flex;flex-direction:column;gap:var(--space-xs)}.token-meta strong,.case-meta strong{font-size:var(--font-size-sm);line-height:var(--line-height-ui)}.token-meta code,.case-meta code,.type-meta code,.token-meta span,.case-meta span{color:var(--content-tertiary);font-size:var(--font-size-xs);line-height:var(--line-height-body)}
.scrollbar-token-layout{display:block}.scrollbar-token-label{margin-bottom:var(--space-sm);color:var(--content-tertiary);font-size:var(--font-size-xs);font-weight:var(--font-weight-medium)}.scrollbar-style-heading{margin-top:var(--space-lg)}.scrollbar-demo-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--design-grid-gap)}.scrollbar-style-card{overflow:hidden}.scrollbar-live-surface,.scrollbar-overflow-surface{height:150px;overflow:auto;scrollbar-gutter:stable;padding:var(--space-sm);border-bottom:1px solid var(--content-divider);background:var(--surface-soft)}.scrollbar-live-surface span,.scrollbar-overflow-content span{display:block;padding:var(--space-xs) var(--space-sm);border-bottom:1px solid var(--content-divider);color:var(--content-secondary);font-size:var(--font-size-xs);white-space:nowrap}.scrollbar-overflow-content{min-width:620px}.scrollbar-live-surface span:last-child,.scrollbar-overflow-content span:last-child{border-bottom:0}
.foundation-panel{padding:var(--space-lg);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--surface-soft)}.radius-item{display:flex;flex-direction:column;gap:var(--space-xs)}.radius-item small{font-size:var(--font-size-xs);line-height:var(--line-height-ui);color:var(--content-tertiary)}.radius-panel{margin-top:var(--space-md)}.radius-row{display:grid;grid-template-columns:repeat(5,1fr);gap:var(--space-sm)}.radius-item>span{width:42px;height:32px;border:1px solid var(--border-default);background:var(--selection-bg)}
.semantic-groups{display:flex;flex-direction:column;gap:var(--space-md)}.semantic-group{padding:var(--space-lg);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--surface-soft)}.semantic-group>header{display:flex;justify-content:space-between;margin-bottom:var(--space-md)}.semantic-group h3{color:var(--content-heading);font-size:var(--font-size-md)}.semantic-group p{margin-top:var(--space-xs);font-size:var(--font-size-xs);color:var(--content-tertiary)}.semantic-group>header>span{font:var(--font-size-xs) var(--font-mono);color:var(--content-tertiary)}.semantic-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--space-sm)}.semantic-card{overflow:hidden}.semantic-demo{height:78px;padding:var(--space-md);display:flex;align-items:center;justify-content:center;border-bottom:1px solid var(--content-divider);background:var(--surface-soft)}.surface-demo{width:100%;height:100%;display:grid;place-items:center;border:1px solid var(--border-subtle);border-radius:var(--radius-xs);font-size:var(--font-size-xs)}.border-demo{width:100%;height:40px;display:flex;align-items:center;padding:0 var(--space-sm);border:1px solid;border-radius:var(--radius-xs);background:var(--surface-raised);font-size:var(--font-size-xs);color:var(--content-tertiary)}.status-demo{display:inline-flex;align-items:center;gap:var(--space-xs);padding:var(--space-xs) var(--space-sm);border-radius:var(--radius-pill);font-size:var(--font-size-sm)}.status-demo i{width:6px;height:6px;border-radius:var(--radius-pill)}
.elevation-grid,.component-strip{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--design-grid-gap)}.elevation-case{min-height:230px;padding:var(--space-lg);display:flex;flex-direction:column;justify-content:center;gap:var(--space-lg);border:1px solid var(--border-hairline);border-radius:var(--radius-sm);background:var(--surface-soft)}.mini-project{position:relative;min-height:88px;padding:var(--space-md);display:flex;flex-direction:column;gap:var(--space-sm);overflow:hidden;border:1px solid var(--project-card-border);border-radius:var(--project-card-radius);background:var(--surface-card-solid);box-shadow:var(--project-card-shadow)}.mini-project strong,.mini-project span{position:relative;z-index:1}.mini-project span{font-size:var(--font-size-sm);color:var(--content-secondary)}.hover-case{transform:translateY(-2px);box-shadow:var(--project-card-hover-shadow)}.mini-popup{width:190px;align-self:center;padding:var(--space-md);display:flex;flex-direction:column;gap:var(--space-sm);border:1px solid var(--popup-border);border-radius:var(--popup-radius);background:var(--popup-background);box-shadow:var(--elevation-popup)}.mini-popup span{font-size:var(--font-size-sm);color:var(--content-secondary)}.mini-chat{width:190px;height:90px;align-self:center;display:flex;align-items:center;gap:var(--space-sm);padding:var(--space-md);border:1px solid var(--gugu-chat-border);border-radius:var(--gugu-chat-radius);background:var(--gugu-chat-bg);box-shadow:var(--gugu-chat-shadow)}.mini-chat>span{width:32px;height:32px;display:grid;place-items:center;border-radius:var(--radius-pill);color:var(--content-on-accent);background:var(--gugu-fab-bg)}.mini-chat div,.case-meta{display:flex;flex-direction:column;gap:var(--space-xs)}.mini-chat small{font-size:var(--font-size-xs);color:var(--content-tertiary)}
.contract-card{min-height:94px;display:flex;align-items:center;gap:var(--space-md);padding:var(--space-lg);border:1px solid var(--design-card-border);border-radius:var(--design-card-radius);background:var(--design-card-bg)}.contract-icon{width:38px;height:38px;display:grid;place-items:center;flex-shrink:0;border-radius:var(--radius-xs);color:var(--action-primary);background:var(--action-soft)}.contract-icon.gugu{color:var(--content-on-accent);background:var(--gugu-fab-bg)}.contract-icon.danger{color:var(--danger-button-fg);background:var(--danger-button-bg);border:1px solid var(--danger-button-border)}.contract-card div{min-width:0;display:flex;flex-direction:column;gap:var(--space-xs)}.contract-card strong{font-size:var(--font-size-sm)}.contract-card small{font-size:var(--font-size-xs);color:var(--content-tertiary)}
.index-groups{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--design-grid-gap)}.index-group{padding:var(--space-md);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--surface-soft)}.index-group header{display:flex;justify-content:space-between;margin-bottom:var(--space-sm)}.index-group h3{font-size:var(--font-size-sm)}.index-group header span{font:var(--font-size-xs) var(--font-mono);color:var(--content-tertiary)}.index-grid{display:flex;flex-direction:column;gap:var(--space-xs)}.index-card{min-height:38px;padding:var(--space-sm);display:flex;align-items:center;justify-content:space-between;box-shadow:none}.index-dot{width:18px;height:18px;border:1px solid var(--border-subtle);border-radius:var(--radius-compact)}
@media(max-width:1100px){.theme-matrix,.palette-gallery,.token-grid,.semantic-grid,.elevation-grid,.component-strip{grid-template-columns:repeat(2,minmax(0,1fr))}.scrollbar-demo-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.index-groups{grid-template-columns:1fr}}
@media(max-width:760px){.design-hero{position:static;flex-direction:column;align-items:flex-start;gap:var(--space-sm)}.hero-copy p{white-space:normal}.theme-matrix,.palette-gallery,.token-grid,.semantic-grid,.elevation-grid,.component-strip,.scrollbar-demo-grid{grid-template-columns:1fr}.radius-row{grid-template-columns:repeat(3,1fr)}}
@media(max-width:760px){.product-frame{aspect-ratio:auto;height:70vh}.motion-token-grid{grid-template-columns:1fr}}
.contracts-detail{margin-top:var(--space-xl);padding-top:var(--space-xl);border-top:1px solid var(--content-divider)}.contracts-detail .preview-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--design-grid-gap)}.contracts-detail .preview-card{overflow:hidden;border:1px solid var(--design-card-border);border-radius:var(--design-card-radius);background:var(--design-card-bg);box-shadow:var(--elevation-card)}.contracts-detail .preview-stage{height:150px;display:grid;place-items:center;padding:var(--space-lg);background:var(--surface-soft);border-bottom:1px solid var(--content-divider)}
.contracts-detail .resize-textarea-preview{margin-top:var(--space-sm)}
.contracts-detail .resize-textarea-stage{height:auto;min-height:150px}
.contracts-detail .resize-textarea-demo-grid{width:100%;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-md)}
.contracts-detail .resize-textarea-case{min-width:0;display:flex;flex-direction:column;gap:var(--space-xs);color:var(--content-secondary);font-size:var(--font-size-xs)}
.contracts-detail .resize-textarea-sample{width:100%;height:110px;min-height:110px;padding:var(--space-sm);font:var(--font-size-sm)/var(--line-height-body) var(--font-sans)}
.contracts-detail .panel-stage{background:linear-gradient(145deg,color-mix(in srgb,var(--action-primary) 12%,var(--surface-base)),var(--surface-base))}.contracts-detail .panel-preview{width:76%;height:104px;padding:var(--space-md);display:flex;flex-direction:column;gap:var(--space-xs);background:var(--panel-glass-bg);border:1px solid var(--panel-glass-border);border-radius:var(--card-radius);box-shadow:var(--panel-glass-shadow);backdrop-filter:var(--panel-glass-blur)}.contracts-detail .panel-preview strong,.contracts-detail .modal-preview strong{font-size:var(--font-size-sm)}.contracts-detail .panel-preview span,.contracts-detail .modal-preview span{color:var(--content-secondary);font-size:var(--font-size-xs)}
.contracts-detail .modal-preview{width:82%;padding:var(--space-lg);display:flex;flex-direction:column;gap:var(--space-xs);background:var(--modal-card-bg);border:1px solid var(--modal-card-border);border-radius:var(--card-radius);box-shadow:var(--modal-card-shadow),inset 0 1px 0 var(--modal-card-highlight)}
.confirm-preview{overflow:hidden}.confirm-preview-stage{min-height:132px;display:flex;align-items:center;justify-content:space-between;gap:var(--space-lg);padding:var(--space-lg);background:var(--surface-soft);border-bottom:1px solid var(--content-divider)}.confirm-preview-copy{display:flex;flex-direction:column;gap:var(--space-xs)}.confirm-preview-copy strong{font-size:var(--font-size-sm)}.confirm-preview-copy span{max-width:360px;color:var(--content-tertiary);font-size:var(--font-size-xs);line-height:var(--line-height-body)}
.contracts-detail .meta{padding:var(--space-md);display:flex;flex-direction:column;gap:var(--space-xs)}.contracts-detail .meta strong{font-size:var(--font-size-sm)}.contracts-detail .meta code,.contracts-detail .subhead code{color:var(--selection-fg);font:var(--font-size-xs) var(--font-mono)}.contracts-detail .meta span{color:var(--content-tertiary);font-size:var(--font-size-xs)}
.contracts-detail .subhead{display:flex;align-items:end;justify-content:space-between;gap:var(--space-md);margin:var(--space-xl) 0 var(--space-md)}.contracts-detail .subhead h3{font-size:var(--font-size-md)}.contracts-detail .subhead p{margin-top:var(--space-xs);color:var(--content-tertiary);font-size:var(--font-size-xs)}
.contracts-detail .note-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:var(--design-grid-gap)}.contracts-detail .note-swatch{height:118px;padding:var(--space-md);display:flex;flex-direction:column;gap:var(--space-sm);border-bottom:1px solid var(--content-divider)}.contracts-detail .note-swatch strong{font-size:var(--font-size-md)}.contracts-detail .note-swatch span{color:var(--content-secondary);font-size:var(--font-size-sm)}
@media(max-width:1000px){.contracts-detail .preview-grid{grid-template-columns:1fr}.contracts-detail .note-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:640px){.contracts-detail .note-grid{grid-template-columns:1fr}}
.divider-example > div { display: grid; gap: var(--space-xs); padding-block: var(--settings-divider-gap); font-size: var(--font-size-sm); }
.divider-example > div + div { border-top: 1px solid var(--panel-divider); }
.divider-example small { color: var(--content-secondary); }
.font-family-section{margin-top:var(--space-xl)}.font-family-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--space-sm)}.font-family-card{min-width:0;overflow:visible;border:1px solid var(--border-subtle);border-radius:var(--radius-sm);background:var(--surface-soft)}.font-family-sample{min-height:84px;display:flex;align-items:center;padding:var(--space-xl) var(--space-lg);border-bottom:1px solid var(--content-divider);font-size:var(--font-size-md);line-height:var(--line-height-body);color:var(--content-primary)}.font-family-meta{display:flex;flex-direction:column;gap:var(--space-xs);padding:var(--space-md)}.font-family-meta strong{font-size:var(--font-size-sm);line-height:var(--line-height-ui)}.font-family-meta code{overflow:hidden;color:var(--selection-fg);font:var(--font-size-xs)/var(--line-height-ui) var(--font-mono);text-overflow:ellipsis;white-space:nowrap}.font-family-meta span{color:var(--content-tertiary);font-size:var(--font-size-xs);line-height:var(--line-height-body)}
@media(max-width:1100px){.font-family-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:640px){.font-family-grid{grid-template-columns:1fr}}
.rename-token-preview { min-height: 74px; display: flex; align-items: center; padding: var(--space-lg); overflow: visible; }
.rename-token-preview .rename-sizer { min-width: 86px; }
.rename-token-grid { margin-top: var(--space-md); }
.rename-token-swatch { height: 56px; display: grid; place-items: center; border-bottom: 1px solid var(--content-divider); }
.rename-token-swatch > span { display: block; min-width: 38px; height: 20px; border: 1px solid var(--border-default); background: var(--surface-raised); }
.rename-token-swatch code { color: var(--content-secondary); font: var(--font-size-xs) var(--font-mono); }
.progress-token-preview { min-height: 74px; display: flex; align-items: center; padding: var(--space-lg); }
.progress-token-sample { display: flex; align-items: center; gap: var(--space-sm); width: min(360px, 100%); color: var(--content-tertiary); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums; }
.progress-token-track { flex: 1; height: var(--progress-track-height); overflow: hidden; border: 0; border-radius: var(--progress-track-radius); background: var(--progress-track-bg); }
.progress-token-track span { display: block; width: 68%; height: 100%; border-radius: inherit; background: var(--progress-fill-bg); }
.progress-token-swatch { height: 56px; display: grid; place-items: center; border-bottom: 1px solid var(--content-divider); }
.progress-token-swatch > span { display: block; }

</style>

// 首页工作流的统一节奏。组件挂载和回复仍由各自的就绪条件决定。
export const workflowPace = {
  heroDelay: 950,
  cursorAppear: 60,
  cursorMove: 420,
  cursorDown: 75,
  cursorUp: 65,
  actionGap: 140,
  read: 520,
  chatTransition: 420,
  typeCharacter: 28,
  toolRun: 650,
  toolReply: 160,
} as const

/** 旧拖拽演示的节奏，保留运行时接收指针事件所需的时间。 */
const beat = (ms: number) => Math.max(0, Math.round(ms * 0.6))

export const demoPace = {
  retry: beat(800),
  chatResult: beat(4200),
  chatReset: beat(1400),
  targetRetry: beat(900),
  prepare: beat(1500),
  press: beat(150),
  threshold: beat(90),
  step: 14,
  settle: beat(340),
  drop: beat(1000),
  result: beat(5200),
  reset: beat(1300),
} as const

// 多智能体镜头的阅读停留时间（毫秒），移动与点击沿用 workflowPace。
export const agentPace = {
  acknowledge: 1200, dispatch: 1150, layout: 1850, signup: 2100, return: 250, summary: 850,
} as const

type LocaleMessages = Record<string, any>

export function applyOnboardingPatches(messages: Record<'zh-CN' | 'ja-JP' | 'en-US', LocaleMessages>) {
  Object.assign((messages['zh-CN'] as Record<string, any>).onboardingUi, { brand: '咕咕', apiKey: 'API Key', progress: '引导进度' })
  Object.assign((messages['ja-JP'] as Record<string, any>).onboardingUi, { brand: 'グーグー', apiKey: 'API Key', progress: 'ガイドの進行状況' })
  Object.assign((messages['en-US'] as Record<string, any>).onboardingUi, { brand: 'GUGU', apiKey: 'API key', progress: 'Guide progress' })
  Object.assign((messages['zh-CN'] as Record<string, any>).onboardingUi, { modelSettings: '模型设置', style: { mode: '显示模式' } })
  Object.assign((messages['ja-JP'] as Record<string, any>).onboardingUi, { modelSettings: 'モデル設定', style: { mode: '表示モード' } })
  Object.assign((messages['en-US'] as Record<string, any>).onboardingUi, { modelSettings: 'Model settings', style: { mode: 'Display mode' } })
  Object.assign((messages['zh-CN'] as Record<string, any>).onboardingUi.steps, { style: '选择样式' })
  Object.assign((messages['ja-JP'] as Record<string, any>).onboardingUi.steps, { style: '表示スタイル' })
  Object.assign((messages['en-US'] as Record<string, any>).onboardingUi.steps, { style: 'Choose a style' })
  Object.assign((messages['zh-CN'] as Record<string, any>).onboardingUi.copy, { style: '选择你喜欢的显示样式，之后也可以在个人设置中随时调整。' })
  Object.assign((messages['ja-JP'] as Record<string, any>).onboardingUi.copy, { style: '好みの表示スタイルを選択してください。個人設定からいつでも変更できます。' })
  Object.assign((messages['en-US'] as Record<string, any>).onboardingUi.copy, { style: 'Choose the display style you prefer. You can change it anytime under Personal → General.' })
  Object.assign((messages['zh-CN'] as Record<string, any>).onboardingUi.demo, { style: { chrome: '显示设置', screen: '样式预览', title: '选择你的风格', description: '样式会立即应用' } })
  Object.assign((messages['ja-JP'] as Record<string, any>).onboardingUi.demo, { style: { chrome: '表示設定', screen: 'スタイルプレビュー', title: 'スタイルを選択', description: '選択はすぐに反映されます' } })
  Object.assign((messages['en-US'] as Record<string, any>).onboardingUi.demo, { style: { chrome: 'Display settings', screen: 'Style preview', title: 'Choose your style', description: 'Your choice applies immediately' } })
  messages['zh-CN'].preferences.paletteNames = { neutral: '墨灰', cafe: '咖啡', red: '陶红', blue: '港湾蓝', green: '林间绿' }
  messages['ja-JP'].preferences.paletteNames = { neutral: '墨色', cafe: 'カフェ', red: 'テラコッタ', blue: '港の青', green: '森の緑' }
  messages['en-US'].preferences.paletteNames = { neutral: 'Ink', cafe: 'Cafe', red: 'Terra', blue: 'Harbor', green: 'Grove' }
}

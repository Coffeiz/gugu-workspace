import { createI18n } from 'vue-i18n'
import type { SupportedLocale } from '@/i18n/types'
import { home } from './stories'
import { preview } from './preview'

const locales = Object.keys(home) as SupportedLocale[]
export const demoI18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: Object.fromEntries(locales.map(locale => [
    locale, { site: { home: home[locale], preview: preview[locale] } },
  ])),
})
export function setDemoLocale(locale: SupportedLocale) {
  demoI18n.global.locale.value = locale
}
export function getDemoLocale(): SupportedLocale {
  return demoI18n.global.locale.value as SupportedLocale
}
export function previewText(key: string, params: Record<string, string | number> = {}) {
  return demoI18n.global.t(`site.preview.${key}`, params)
}

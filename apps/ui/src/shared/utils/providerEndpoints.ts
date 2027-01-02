export interface EndpointPresetOption {
  id: string
  label: string
  url: string
  protocols?: readonly string[]
}

export const FIXED_ENDPOINT_PROVIDERS = new Set(['minimax', 'glm', 'glm-coding', 'deepseek', 'mimo', 'opencode'])

export function sameProviderFamily(a: string, b: string): boolean {
  if (a === b) return true
  return (a === 'glm' || a === 'glm-coding') && (b === 'glm' || b === 'glm-coding')
}

export function endpointUrlOrigin(value: string): string | null {
  try {
    if (!value || value.includes('{')) return null
    const parsed = new URL(value.trim())
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}:${parsed.port || (parsed.protocol === 'https:' ? '443' : '80')}`
  } catch {
    return null
  }
}

export function localizeEndpointPresets(
  provider: string,
  presets: readonly EndpointPresetOption[],
  translate: (key: string) => string,
  hasKey: (key: string) => boolean = () => true,
): EndpointPresetOption[] {
  const normalized = sameProviderFamily(provider, 'glm') ? 'glm' : provider
  return presets.map(preset => {
    const key = `endpointPresets.${normalized}.${preset.id}`
    return hasKey(key) ? { ...preset, label: translate(key) } : preset
  })
}

export function endpointPresetsFromSnapshot(
  snapshot: Record<string, any> | null,
  provider: string,
): readonly EndpointPresetOption[] {
  if (snapshot && sameProviderFamily(String(snapshot.provider || ''), provider) && Array.isArray(snapshot.endpoint_presets)) {
    return snapshot.endpoint_presets as readonly EndpointPresetOption[]
  }
  return []
}

export function allowCustomBaseUrlFromSnapshot(
  snapshot: Record<string, any> | null,
  provider: string,
): boolean {
  if (snapshot && sameProviderFamily(String(snapshot.provider || ''), provider) && typeof snapshot.allow_custom_base_url === 'boolean') {
    return snapshot.allow_custom_base_url
  }
  return !FIXED_ENDPOINT_PROVIDERS.has(provider)
}

export function selectedEndpointPresetId(
  presets: readonly EndpointPresetOption[],
  baseUrl: string,
  apiFormat: string,
): string {
  const exact = presets.find(item => item.url === baseUrl && (!item.protocols || item.protocols.includes(apiFormat)))
  if (exact) return exact.id
  return presets.find(item => item.url === baseUrl)?.id ?? ''
}

export function endpointPresetForInterface(
  presets: readonly EndpointPresetOption[],
  currentBaseUrl: string,
  nextFormat: string,
): EndpointPresetOption | null {
  if (!presets.length) return null
  const currentPreset = presets.find(item => item.url === currentBaseUrl)
  if (currentPreset?.protocols?.includes(nextFormat)) return null
  const variantPrefix = currentPreset?.id.includes('-') ? `${currentPreset.id.split('-')[0]}-` : ''
  return presets.find(item => (!variantPrefix || item.id.startsWith(variantPrefix)) && item.protocols?.includes(nextFormat))
    ?? presets.find(item => item.protocols?.includes(nextFormat))
    ?? null
}

export function needsApiKeyReentry(
  stored: { provider: string; base_url: string },
  target: { provider: string; base_url: string },
  presets: readonly EndpointPresetOption[],
): boolean {
  if (!sameProviderFamily(stored.provider, target.provider)) return true
  const storedOrigin = endpointUrlOrigin(stored.base_url)
  const targetOrigin = endpointUrlOrigin(target.base_url)
  if (!storedOrigin && !targetOrigin) return false
  if (storedOrigin && targetOrigin && storedOrigin === targetOrigin) return false
  const officialOrigins = new Set(
    presets.map(preset => endpointUrlOrigin(preset.url)).filter((origin): origin is string => Boolean(origin)),
  )
  if (storedOrigin && targetOrigin && officialOrigins.has(storedOrigin) && officialOrigins.has(targetOrigin)) return false
  return true
}

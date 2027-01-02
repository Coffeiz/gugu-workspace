import { describe, expect, it } from 'vitest'
import { nativeProviders, normalizeApprovalMode, supportsApprovalMode } from '../src/shared/ui.js'

describe('三档审批 IR 与驱动能力声明', () => {
  it('各驱动按真实能力声明支持的审批档位', () => {
    expect(nativeProviders.codex.approvals).toEqual(['confirm', 'smart', 'full'])
    expect(nativeProviders.antigravity.approvals).toEqual(['confirm', 'smart', 'full'])
    expect(nativeProviders.dsh.approvals).toEqual(['confirm', 'full'])
    expect(nativeProviders.minimax.approvals).toEqual(['confirm', 'smart', 'full'])
    expect(nativeProviders.workbuddy.approvals).toEqual(['confirm', 'smart'])
  })

  it('supportsApprovalMode 仅放行当前驱动声明的档位', () => {
    expect(supportsApprovalMode('codex', 'confirm')).toBe(true)
    expect(supportsApprovalMode('codex', 'smart')).toBe(true)
    expect(supportsApprovalMode('codex', 'full')).toBe(true)
    expect(supportsApprovalMode('codex', 'auto')).toBe(false)
    expect(supportsApprovalMode('antigravity', 'smart')).toBe(true)
    expect(supportsApprovalMode('minimax', 'smart')).toBe(true)

    expect(supportsApprovalMode('workbuddy', 'confirm')).toBe(true)
    expect(supportsApprovalMode('workbuddy', 'smart')).toBe(true)
    expect(supportsApprovalMode('workbuddy', 'full')).toBe(false)
    expect(supportsApprovalMode('workbuddy', 'auto')).toBe(false)
  })

  it('normalizeApprovalMode 将历史 auto 按驱动真实语义迁移，非法值回落 confirm', () => {
    expect(normalizeApprovalMode('workbuddy', 'auto')).toBe('smart')
    expect(normalizeApprovalMode('codex', 'auto')).toBe('full')
    expect(normalizeApprovalMode('antigravity', 'auto')).toBe('full')
    expect(normalizeApprovalMode('dsh', 'auto')).toBe('full')
    expect(normalizeApprovalMode('minimax', 'auto')).toBe('full')

    expect(normalizeApprovalMode('workbuddy', 'full')).toBe('confirm')
    expect(normalizeApprovalMode('dsh', 'smart')).toBe('confirm')
    expect(normalizeApprovalMode('codex', 'unknown')).toBe('confirm')
    expect(normalizeApprovalMode('codex', undefined)).toBe('confirm')
  })
})

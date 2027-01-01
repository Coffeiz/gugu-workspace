/** Agent 运行周边的固定错误文案统一带 ISO 时间；动态字段只接受安全诊断码。 */
export function writeTimestampedAgentDiagnostic(message: string, code?: string): void {
  const safeCode = code && /^[a-z][a-z0-9_.-]{0,63}$/i.test(code) ? ` code=${code}` : ''
  console.error(`${new Date().toISOString()} [error] ${message}${safeCode}`)
}

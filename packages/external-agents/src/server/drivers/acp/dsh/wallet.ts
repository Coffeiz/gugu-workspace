// 由 DSH 的临时覆盖层单独加载，仅读取官方账户服务公开的钱包，不能依赖咕咕运行时。
export const inject = ['deepseekAccount']

interface Account {
  getBalance(client: { version: string; locale: string; timezoneOffsetSeconds: number }): Promise<{
    status: string
    value?: Wallet[]
    bonusWallets?: Wallet[]
  } | null>
}
interface Wallet { currency: string; balance: string }

export async function apply(ctx: { deepseekAccount: Account }, config: { version: string }) {
  try {
    const result = await ctx.deepseekAccount.getBalance({
      version: config.version,
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    })
    const select = (list: Wallet[] = []) => list.map(({ currency, balance }) => ({ currency, balance }))
    const wallets = result?.status === 'ready'
      ? { normal: select(result.value), bonus: select(result.bonusWallets) } : {}
    process.stdout.write('gugu-wallet ' + JSON.stringify(wallets) + '\n', () => process.exit(0))
  } catch {
    process.exit(1)
  }
}

import type { HarnessUsage } from '../../../../shared/ui.js'
import { object, rows, str, type Frame } from '../../../rpc.js'
import { runDshPlugin } from './plugin.js'

export function dshUsage(data: Frame): HarnessUsage | undefined {
  const wallets = ['normal', 'bonus'].flatMap(key => rows(data[key]).flatMap(w => {
    const currency = w.currency
    const amount = str(w.balance).trim()
    if ((currency !== 'USD' && currency !== 'CNY') || !amount || !Number.isFinite(Number(amount))) return []
    return [{ currency, balance: Number(amount), bonus: key === 'bonus' } as const]
  }))
  if (wallets.length) return { type: 'balance', wallets }
}

export async function readWallet(version: string, command: (args: string[]) => Promise<{stdout: string}>) {
  return dshUsage(object(await runDshPlugin('wallet', { version }, command)))
}

import type { NativeDriver } from '../../shared/ui.js'

export interface Product {
  app: string
  bundle: string
  macEntry: string
  windowsEntry: string
}

export const products: Record<NativeDriver, Product> = {
  codex: { app: 'Codex', bundle: 'com.openai.codex', macEntry: 'codex', windowsEntry: 'codex.exe' },
  antigravity: { app: 'Antigravity', bundle: 'com.google.antigravity', macEntry: 'agy', windowsEntry: 'agy.exe' },
  dsh: { app: 'DeepSeek Harness', bundle: 'com.deepseek.dsh', macEntry: 'runtime/cli/bin/dsh', windowsEntry: 'dsh.exe' },
  workbuddy: {
    app: 'WorkBuddy', bundle: 'com.tencent.workbuddy.mac',
    macEntry: 'app.asar.unpacked/cli/bin/codebuddy', windowsEntry: 'resources/app.asar.unpacked/cli/bin/codebuddy',
  },
  minimax: {
    app: 'MiniMax Code', bundle: 'com.minimax.agent.cn',
    macEntry: 'mcode', windowsEntry: 'mcode.exe',
  },
}

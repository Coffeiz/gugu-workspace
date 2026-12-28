import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'

// Both hosts compile the same source. Only the demo entry points enable these adapters.
export function demoIntegration(directory: string) {
  const root = realpathSync(directory)
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  const aliases: { find: string | RegExp; replacement: string }[] = Object.entries<string>(
    manifest.exports,
  ).map(([key, file]) => ({
    find: (manifest.name + key.slice(1)) as string,
    replacement: resolve(root, file),
  }))
  aliases.unshift({ find: /^@\/services\/sfx$/, replacement: root + '/src/components/silentSfx.ts' })
  aliases.unshift({
    find: '@/composables/files/useFileViewMode',
    replacement: root + '/src/components/useFileViewMode.ts',
  })
  const assets = resolve(root, 'assets')
  const files = new Map<string, string>()
  for (const name of readdirSync(assets, { recursive: true, encoding: 'utf8' })) {
    if (/\.(png|txt|md|json)$/.test(name))
      files.set('/demo-files/' + name.replaceAll('\\', '/'), resolve(assets, name))
  }
  const plugin = {
    configureServer(server: {
      middlewares: {
        use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void
      }
    }) {
      server.middlewares.use((req, res, next) => {
        const file = files.get(req.url?.split('?')[0] ?? '')
        if (!file) return next()
        res.setHeader(
          'Content-Type',
          file.endsWith('.png')
            ? 'image/png'
            : file.endsWith('.json')
              ? 'application/json'
              : 'text/plain; charset=utf-8',
        )
        res.end(readFileSync(file))
      })
    },
    generateBundle(this: { emitFile(asset: { type: 'asset'; fileName: string; source: Buffer }): void }) {
      for (const [url, file] of files)
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: readFileSync(file) })
    },
    name: 'gugu-demo-fixtures',
    enforce: 'pre' as const,
    resolveId(id: string, importer?: string) {
      if (!importer?.split('?')[0]?.endsWith('/desktop/external-agents/index.vue')) return
      if (id === './composables/useExternalAgents') return resolve(root, 'src/agents/agentFixtures.ts')
      if (id === '../shell/components/DesktopGuguChat.vue') return resolve(root, 'src/agents/AgentChat.vue')
    },
  }
  return { aliases, plugin }
}

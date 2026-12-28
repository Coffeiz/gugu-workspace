import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export async function copyPlugin(dir: string, plugin: string) {
  const name = join(dir, plugin + '.mjs')
  await writeFile(name, await readFile(new URL('./' + plugin + '.js', import.meta.url)))
  return name
}

export async function runDshPlugin(
  plugin: 'wallet' | 'history' | 'catalog' | 'rename' | 'conversations',
  config: Record<string, string>,
  command: (args: string[]) => Promise<{ stdout: string }>,
): Promise<unknown> {
  const marker = 'gugu-' + plugin
  const dir = await mkdtemp(join(tmpdir(), marker + '-'))
  try {
    const name = await copyPlugin(dir, plugin)
    const patch = join(dir, 'patch.yml')
    await writeFile(join(dir, 'package.json'), '{"type":"module"}')
    await writeFile(join(dir, 'storage.js'), await readFile(new URL('./storage.js', import.meta.url)))
    await writeFile(patch, JSON.stringify([{ insert: [{ id: marker, name, config }] }]))
    const { stdout } = await command(['--profile', 'acp', '--patch', patch])
    const line = stdout.split('\n').find(l => l.startsWith(marker + ' '))
    if (!line) throw new Error('未收到原生服务响应')
    return JSON.parse(line.slice(marker.length + 1))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

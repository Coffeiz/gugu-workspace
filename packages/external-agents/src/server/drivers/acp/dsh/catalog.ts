// 独立加载到 DSH，枚举模型时不创建原生会话。
export const inject = ['llm', 'acpAppStartup', 'agents']
interface Llm {
  listProviders(): { id: string; name: string }[]
  listModels(provider: string): Promise<{ id: string; name: string }[]>
}
async function list(llm: Llm) {
  const groups = await Promise.allSettled(llm.listProviders().map(async provider =>
    (await llm.listModels(provider.id)).map(model => ({
      id: JSON.stringify([provider.id, model.id]), name: model.name, group: provider.name,
      label: provider.name + ' · ' + model.name,
    }))))
  return groups.flatMap(group => group.status === 'fulfilled' ? group.value : [])
}

export function apply(ctx: { llm: Llm }) {
  // 配置和账号适配器在插件挂载后才就绪，不能在 apply 中阻塞启动。
  void enumerate(ctx.llm).catch(() => process.exit(1))
}
async function enumerate(llm: Llm) {
  let choices = await list(llm)
  for (const ms of [100, 250, 500, 1000]) {
    if (choices.length) break
    await new Promise(resolve => setTimeout(resolve, ms))
    choices = await list(llm)
  }
  if (!choices.length) process.exit(1)
  process.stdout.write('gugu-catalog ' + JSON.stringify(choices) + '\n', () => process.exit(0))
}

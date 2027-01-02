import { Jieba } from '@node-rs/jieba'
import { dict } from '@node-rs/jieba/dict.js'
import type { RagJieba } from './tokenizer.js'

let instance: RagJieba | undefined

const lazyJieba: RagJieba = {
  cut(text, hmm) {
    instance ??= Jieba.withDict(dict)
    return instance.cut(text, hmm)
  },
}

/** 与 1.7.7 相同，使用包内词典并固定 HMM=false。 */
export function getAgentRagJieba(): RagJieba {
  return lazyJieba
}

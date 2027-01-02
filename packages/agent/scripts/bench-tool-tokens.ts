// 只测合成数据。分词器由独立临时目录提供，不进入客户端依赖或模型请求路径。
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { projectToolResult } from '../dist/providers/tool-result-format.js'
import { projectAgentResult } from '../dist/tools/agents/directory.js'

const requireTokenizer = createRequire(resolve(process.argv[2] || '.', 'package.json'))
const rows = (make: (i: number) => object) => Array.from({ length: 10 }, (_, i) => make(i + 1))
const date = '2026-12-29'
const samples: Record<string, unknown> = {
  list_projects: rows(i => ({ id:i, name:'示例项目'+i, status:'active', color:'blue', deadline:'2026-12-31',
    start_date:'2026-12-01', client:'合成客户'+i, contact_id:i, stages_done:2, stages_total:5 })),
  list_contacts: rows(i => ({ id:i, name:'合成联系人'+i, email:'demo'+i+'@example.org', phone:null, address:null, notes:'测试备注' })),
  list_mail: { items:rows(i => ({ account:'example', uid:i, validity:12345, subject:'项目进度通知 '+i,
    from:'demo@example.org', from_name:'合成用户', date:date+'T10:00:00Z', seen:false, snippet:'本周进展请查阅附件。' })) },
  list_events: rows(i => ({ id:i, title:'项目会议'+i, date, time:'10:00', end_time:'11:00' })),
  list_scheduled_tasks: rows(i => ({ id:i, name:'测试任务'+i, when:'每天 08:00', schedule_status:'active' })),
  canvas_list: { canvases:rows(i => ({ canvas_id:i, title:'示例画布'+i })) },
  agent_list: projectAgentResult('agent_list', { sessions:rows(i => ({ session_id:i, title:'核对项目资料 '+i,
    platform:'gugu', execution_phase:'idle', updated_at:date+'T15:30:00Z' })) }),
  agent_wait: { state:'ready', results:rows(i => ({ target:'session:'+i, status:'completed', delivery_id:'demo-'+i })) },
  agent_read: { items:rows(i => ({ type:'message', role:i%2?'user':'assistant', content:'核对任务 '+i })) },
  get_project: { stages:[{ id:1, name:'验收', todos:rows(i => ({ id:i, text:'核对事项 '+i, done:false })) }] },
  global_search: { groups:[{ source_type:'project', items:rows(i => ({ id:i, title:'文档 '+i })) }] },
  web_search: { results:rows(i => ({ title:'示例文档 '+i, url:'https://example.org/docs/'+i, snippet:'工具说明。' })) },
  image_search: { results:rows(i => ({ title:'图片 '+i, image_url:'https://example.org/'+i+'.jpg', width:1024, height:768 })) },
  search_tools: { results:[{ name:'demo', parameters:rows(i => ({ name:'arg_'+i, type:'string', required:false })), schema:{ type:'object' } }] },
  note_get: { node:{ content_md:'长正文\n'.repeat(100) } },
  list_recent_attachments: { items:[{id:1},{id:2}] },
  agent_cancel: { status:'cancelled', target:'child:abc12345' },
}
for (const encoding of ['o200k_base','cl100k_base']) {
  const { encode } = requireTokenizer('gpt-tokenizer/encoding/'+encoding)
  let total = 0
  for (const [name, value] of Object.entries(samples)) {
    const { text } = projectToolResult(name, value)
    const count = encode(text).length
    total += count
    console.log(encoding, name, count)
    if (process.argv[3] === name) console.log(text)
  }
  console.log(encoding, '合计', total)
}

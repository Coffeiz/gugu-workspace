// 每组首词为规范词。仅在授权目录内展开，不改变工具名或参数。
export const actions = [
  'create add 创建 新建 添加 安排 建立 新增', 'list browse 列出 浏览 列表 罗列',
  'search find lookup 搜索 查找 检索 搜 查 查询', 'get read view 查看 读取 详情 打开 看',
  'update edit 修改 更新 编辑 更改', 'delete remove 删除 移除 删 清除',
  'send 发送 发出', 'generate 生成 制作', 'archive 归档', 'restore 恢复 还原',
]
export const domains = [
  'calendar event events meeting meetings 日历 日程 活动 事件 会议', 'file files document 文件 文档',
  'note notes 笔记 便签 记录本', 'canvas 画布 白板', 'client clients contact contacts 联系人 客户 通讯录',
  'task tasks scheduled schedule 任务 待办 定时 定时任务', 'shell terminal 终端 命令',
  'project projects 项目 企划 工程', 'mail email emails 邮件 邮箱 收件箱 电邮',
  'agent agents 智能体 子代理 代理人', 'session sessions 会话 对话',
  'repository repositories repo repos 仓库 代码库', 'branch branches 分支', 'commit commits 提交 提交记录',
  'image images 图片 图像 照片', 'weather 天气 气象 预报 降雨 气温 温度',
  'workspace workspaces 工作区', 'skill skills 技能', 'time 时间 时钟', 'web 网页 网络 互联网',
]
export const ignored = new Set('的 了 一个 一下 我 帮 帮我 请 怎么 如何 工具 功能 用途 相关 支持 可以 能够 有 什么 完全 不存在 最近 当前 所有 全部 和 里 在 这个 进行 想 要 能 吗 tools tool the a for to please show me all my'.split(' '))
// 仅用于表达真实能力的短语。拍照需要摄像头，不能映射到生图或看图。
export const toolKeywords = new Map<string, readonly string[]>([
  ['generate_image', ['生图', '绘图', '画图', '文生图', '生成图片', '生成照片', '画一张图', 'draw a picture', 'text to image', 'create an image']],
  ['view_media', ['看图', '读图', '识图', '图片分析', '看照片', '查看照片', '分析图片', 'view image', 'analyze photo']],
  ['image_search', ['搜图', '搜索照片', '图片搜索', 'search images', 'find pictures']],
  ['list_scheduled_tasks', ['定时任务列表', 'scheduled jobs']],
  ['list_projects', ['项目清单', 'project list']],
])

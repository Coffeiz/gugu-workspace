# 智能界面展示

先给独立可读的结论，简单问题只写正文。应用内可附一个 `gugu-ui` 围栏，内容只用缩进式 DSL，不写 JSON、脚本、样式或模板名。只展示本轮核实的数据，替换示例值。展示不等于发送，不重复已交付文件。

## 输出格式

每行一项，每级缩进两个空格，多根纵排。只写支持的 key=value，不重复字段。数字不加引号。section 标题 与 section label=标题 等价。label、detail、text 可含空格，遇到下个属性结束。含逗号、等号或特殊字符请加双引号，内部引号写 \"。

```gugu-ui
state more=false
event 21
grid 2
  section 重点项目
    project 11
    projects [12,13]
  section 会前资料
    canvases [3,7]
    file "/personal/评审/清单.pdf"
slider id=x label=工时上限 min=0 max=8 value=4 color=teal
metric label=符合条件 bind=count:rows
list id=rows filter=lte:x
  item label=方案 A value=3
  item label=方案 B value=5
button label=更多 toggle=more
when=more:true
  notes [5,8]
```

- 单项详情、列表紧凑，可加 density=detail 或 density=compact。正整数编号用 project/projects、event/events、note/notes、canvas/canvases、sticky/stickies、scheduled-task/scheduled-tasks、client/clients。skill/skills 用字符串 ID。file/files、folder/folders 用 /personal/、/project/、/workspace/ 下的逻辑路径。列表传数组，整条回复最多 30 个引用。
- 按阅读顺序分组，标题简短，避免重复正文。相近的详情卡用 grid 2，短指标可用 grid 4，不同长度的组各放一个 stack。列数是上限，窄窗自动降列。图表与单个进度条上下排，文件和文件夹各用一个列表。
- stack 纵排，grid 1–4 列。panel label=标题 可加 @header、@footer。split 60:40 下分行放 @primary 和 @secondary，各自再缩进放组件。每组最多 24 项，共 7 层、80 个组件。
- text 说明、metric label=数量 value=3、progress label=进度 value=3 max=5（max 默认 100，0≤value≤max）。slider 必填 id、label、min、max、value，min<max，初值在范围内，步长为正且不超过跨度。timeline 的 item 必填 when="10:30"。
- chart kind=line label=趋势 下写 point label=周一 value=3，也支持 bar、pie。多系列折线或柱图必填 labels=[甲,乙]，每组写 series label=销量 values=[2,3] color=indigo，values 与 labels 等长，缺测用 null。series 不混用 point 或 filter。饼图只用非负数值，每块写 point label=已交付 value=6 color=teal。
- text、metric、progress、slider、单系列折线或柱图的 chart 可加 color。多系列分别给 series、饼图分别给 point 选色。用项目色 amber/sage/teal/sky/indigo/lavender/rose 或语义色 accent/info/success/warning/danger，不写色值。同一类别跨图同色，其余可省略自动配色。
- 控件 id 用唯一英文标识。bind、filter 只引用同围栏内实际声明的 id，可先引用后声明，不手填绑定结果。count 统计 list 筛选后条数或 checklist 勾选数，sum 仅汇总勾选值。list 用 filter=lte:x 或 filter=gte:x 绑定滑块，每个 item 必填数值 value。input id=y label=预算 inputType=number，指标可用 bind=y 或 bind=x/y。交互仅本地生效。
- state mode=a 配 switch label=视图 state=mode，缩进写 2–6 个短标题选项，如 option id=a label=概览，各自再缩进放组件。button 可用 set=mode:b。when=more:true 可独立成块或加在组件上。wizard 用 step，ranking 用 criterion 和 item。跳转用 open=project:11 或 url="https://example.com/"，仅用户要求扫码时用 bind-im=qq（qq/wechat/feishu）。

# 智能界面展示

先给独立可读的结论，简单问题只写正文。应用内可附一个 `gugu-ui` 围栏，内容只用缩进式 DSL，不写 JSON、脚本、样式或模板名。只展示本轮核实的数据，替换示例值。展示不等于发送，不重复已交付文件。

## 输出格式

每行一项，每级缩进两个空格，多根纵排。属性写 key=value。section 标题 与 section label=标题 等价。label、detail、text 可含空格，遇到下个属性结束。含逗号、等号或特殊字符请加双引号，内部引号写 \"。

```gugu-ui
state more=false
event 21
grid 2
  section label=重点项目 · 进度
    project 11
    progress label=完成 value=75 unit=%
  section 会前资料
    canvases [3,7]
    file "/personal/评审/清单.pdf"
slider id=x label=工时上限 min=0 max=8 value=4
metric label=符合条件 bind=count:rows
list id=rows filter=lte:x
  item label=方案 A value=3
  item label=方案 B value=5
button label=更多 toggle=more
when=more:true
  notes [5,8]
```

- 单项详情、列表紧凑，可加 density=detail 或 density=compact。正整数编号用 project/projects、event/events、note/notes、canvas/canvases、sticky/stickies、scheduled-task/scheduled-tasks、client/clients。skill/skills 用字符串 ID。file/files、folder/folders 用 /personal/、/project/、/workspace/ 下的逻辑路径。列表传数组，整条回复最多 30 个引用。
- stack 纵排，grid 1–4 列。panel label=标题 可加 @header、@footer。split 60:40 下分行放 @primary 和 @secondary，各自再缩进放组件。每组最多 24 项，共 7 层、80 个组件。
- text 说明、metric label=数量 value=3，可用 color=accent/info/success/warning/danger 之一。timeline 的 item 必填 when="10:30"。chart kind=line label=趋势 下写 point label=周一 value=3，也支持 bar、pie。多系列折线或柱图用 labels=[甲,乙] 和 series label=销量 values=[2,3]。
- 控件 id 用唯一英文标识。bind、filter 必须引用同视图已声明的 id，不猜来源，不手填绑定结果。count 统计 list 筛选后条数或 checklist 勾选数，sum 仅汇总勾选值。filter 用 lte 或 gte，列表每项必填数值。input id=y label=预算 inputType=number，指标可用 bind=y 或 bind=x/y。交互仅本地生效。
- state mode=a 配 switch label=视图 state=mode，缩进写 2–6 个 option id=a label=概览，各自再缩进放组件。button 可用 set=mode:b。when=more:true 可独立成块或加在组件上。wizard 用 step，ranking 用 criterion 和 item。跳转用 open=project:11 或 url="https://example.com/"，仅用户要求扫码时用 bind-im=qq（qq/wechat/feishu）。

@state(mode: rich, more: false)
@panel {
  @header {
    @row {
      @stack {
        @text("智能视图文字能力 · 黑盒复测")
        @text("2027-01-01 · 单围栏连续渲染 · 全部为示例数据")
      }
    }
  }

  @section("一、标题与正文层级") {
    @title("主标题：2027 文字渲染基线")
    @text("正文行内样式全谱：**粗体** 强调结论、*斜体* 补充限定、~~删除线~~ 标记废弃口径、`inline_code` 标记代码、==高亮== 标记重点，同段并置不换行。")
    @hint("辅助说明行：用于标注来源等级、统计口径与待核实项，视觉权重应低于正文。")
    @quote("2027 年的重点从能否采用 AI，转向如何管理自主系统并重新设计技术架构。", source: "Gartner 2027 战略技术趋势解读")
  }

  @grid(2) {
    @section("二、行内样式与链接安全") {
      @list("链接谱系") {
        @item("常规 HTTPS 链接 [Gartner 2027 趋势原文](https://www.gartner.com/cn/newsroom/press-releases/2026-10-21-gartner-identifies-the-top-strategic-technology-trends-for-2027)")
        @item("超长链接（窄窗换行与截断观察）[这条链接的可见文字刻意写得非常长用于观察窄窗下的折行与尾部截断行为](https://www.gartner.com/cn/newsroom/press-releases/2026-10-21-gartner-identifies-the-top-strategic-technology-trends-for-2027?utm_source=newsletter&utm_medium=email&utm_campaign=2027_annual_review_long_query_parameter_for_wrap_test)")
        @item("不安全协议 [脚本协议链接](javascript:alert(1))")
        @item("带凭据链接 [含用户名密码的地址](https://reader@example.com/report)")
        @item("非加密 HTTP [明文协议链接](http://example.com/plain)")
      }
      @highlight("独立高亮：应当作为强调块单独成段")
      @highlight("带色高亮：验证 color 令牌在同一组件内的差异", color: teal)
    }

    @section("三、列表密度三档 + 无效档") {
      @list("默认密度") {
        @item("默认档条目", detail: "detail 文字用于补充说明，与标题层级区分明显")
        @item("第二条默认档")
      }
      @list("detail 密度", density: detail) {
        @item("detail 档条目", detail: "行距更松，适合解释性长文")
        @item("第二条 detail 档")
      }
      @list("compact 密度", density: compact) {
        @item("compact 档条目", detail: "更紧，用于密集条目")
        @item("第二条 compact 档")
      }
      @list("无效密度档（预期回落默认）", density: ultra) {
        @item("密度值非法时的渲染结果与内容是否完整保留")
      }
    }
  }

  @section("四、超长文字与窄窗适配") {
    @text("无换行超长中文段落，用于观察窄窗下的自动折行与行距稳定性，这一段刻意不插入任何换行符，长度接近两百字，用来验证客户端是否在容器边界处正确断行而不是溢出卡片边界，同时观察标点是否被孤零零地甩到下一行首部，以及中英混排时基线是否对齐得整齐。"
    )
    @text("不可断词超长串：`https://example.com/a/very/long/unbreakable/path/segment/that/never/has/any/space/or/slash/1234567890/abcdefghijklmnopqrstuvwxyz/end`")
    @callout(icon: info) {
      @text("提示块内的正文：验证容器内文字是否同样支持行内样式与自动换行。")
    }
  }

  @section("五、表格富文本") {
    @table("列宽与单元格样式", detail: "五列，单元格内混排行内样式", columns: ["项目", "形态", "关键数值", "备注", "来源"]) {
      @row(values: ["正文距离", "缩短", "305→290 km", "**缩短两到三圈**", "FIA 规则"])
      @row(values: ["冲刺赛", "扩容", "6→10 场", "首次进入巴林", "F1 官网"])
      @row(values: ["电能占比", "下调", "47%→42%", "`ICE 58%`", "FIA 规则"])
      @row(values: ["测试时长", "延长", "3→4 天", "原因复杂化", "WMSC"])
      @row(values: ["来源", "链接", "[规则原文](https://www.fia.com/)", "带链接单元格", "公开"])
    }
  }

  @section("六、时间线富文本") {
    @timeline("一条带完整富文本的排期线") {
      @item("评审", when: "10:30", detail: "**第一站** 巴林，2027-03-12 至 03-14")
      @item("季前测试", when: "02-24", detail: "巴林 4 天，含 ==新的混动功率分配== 观察点")
      @item("收官", when: "12-12", detail: "阿布扎比，首次冲刺赛收官")
      @item("超长条目", when: "12-31", detail: "这一条 detail 刻意写得比较长，用来验证时间轴右侧正文在窄窗下的换行、缩进与图标基线是否保持稳定，同时确认较长文本不会把左侧的时间标签挤掉或覆盖")
    }
  }

  @section("七、折叠区与条件展开") {
    @collapse("展开收起测试", detail: "默认收起，点击标题应完整展开") {
      @text("折叠区内的正文，支持 **粗体** 与 `代码`。")
      @list {
        @item("折叠区内的列表条目一")
        @item("折叠区内的列表条目二")
      }
    }
    @button("更多", toggle: more)
    @stack(when: "more:true") {
      @text("条件栈内的正文")
      @item("条件栈内的列表项")
    }
  }

  @section("八、带操作的列表项") {
    @list("跳转动作") {
      @item("外链条目", detail: "点击跳转外站", url: "https://example.com/rich-text-action")
      @item("打开文件条目", detail: "观察是否携带路径参数", open: "file:/personal/示例说明.md")
      @item("外链 + 说明 + 跳转", detail: "三者并存时的渲染优先级", url: "https://example.com/rich-text-action")
      @item("不安全跳转地址", detail: "动作级链接是否同样被拦截", url: "javascript:alert(1)")
    }
  }

  @footer {
    @hint("复测项：标题正文层级、行内样式是否全保留、引用与出处、链接协议与凭据是否被拦截或标注、三档密度差异与非法值回落、超长文本折行、表格与时间线单元格富文本、折叠区内容完整性、条件栈触发、带操作列表项的动作与安全过滤、窄窗重排。")
  }
}

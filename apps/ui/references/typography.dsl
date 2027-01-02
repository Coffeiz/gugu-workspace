@panel {
  @header {
    @row {
      @stack {
        @text("文字样式测试台")
        @text("2027-01-01 · 行内 / 块级 / 承载容器三层对照")
      }
    }
  }

  @section("块级层级") {
    @title("标题 title")
    @text("正文 text，用于普通段落与说明句。一段稍微长一点的内容，用来观察换行、段间距和阅读节奏是否稳定。")
    @hint("辅助说明 hint，用于弱化口径、补充条件或标注来源等级。")
  }

  @grid(2) {
    @section("行内样式") {
      @list("同段并置") {
        @item("粗体 **关键结论** ｜ 斜体 *补充判断* ｜ 删除 ~~旧结论~~")
        @item("代码 `run --release` ｜ 链接 [Gartner 2027 趋势](https://www.gartner.com/cn/newsroom/press-releases/2026-10-21-gartner-identifies-the-top-strategic-technology-trends-for-2027)")
        @item("重点 ==自主化== ｜ 数字72 天 ｜ 单位 10.4%")
      }
      @highlight("独立高亮：适合放一句结论")
      @highlight("带色高亮：同一组件的 color 令牌变体", color: teal)
    }

    @section("字号与字重") {
      @text("xl 尺寸 · size: xl", size: xl)
      @text("lg 尺寸 · size: lg", size: lg)
      @text("md 默认尺寸 · size: md", size: md)
      @text("sm 尺寸 · size: sm", size: sm)
      @text("xs 尺寸 · size: xs", size: xs)
      @text("medium 字重 · weight: medium", weight: medium)
      @text("bold 字重 · weight: bold", weight: bold)
      @text("normal 字重 · weight: normal", weight: normal)
    }
  }

  @grid(2) {
    @section("引文与对齐") {
      @quote("2027 年的重点从能否采用 AI，转向如何让自主系统可控地跑在真实业务里。", source: "Gartner 2027 趋势解读")
      @row {
        @text("左对齐 start", align: start)
        @text("居中 center", align: center)
        @text("右对齐 end", align: end)
      }
    }

    @section("列表内的文本分层") {
      @list("标题 + detail 双层") {
        @item("Grok 5 开放测试", detail: "1.8 万亿参数，循环 Transformer，22 万块 GPU 训了 11 天")
        @item("存储涨价传导", detail: "移动 DRAM 涨约 30%，闪存合约价反而环比跌 8%")
      }
      @list("单层条目") {
        @item("只有标题、没有 detail 的写法")
      }
      @list("标题内嵌行内样式") {
        @item("**加粗标题** 搭配 ==高亮片段== 的条目")
      }
    }
  }

  @section("表格里的文字") {
    @table("纯文本单元格", columns: ["项目", "2026", "2027"]) {
      @row(values: ["正赛距离", "305 km", "290 km"])
      @row(values: ["冲刺赛场次", "6 场", "10 场"])
      @row(values: ["电能占比", "47%", "42%"])
      @row(values: ["正赛日期", "—", "3/14 巴林"])
    }
  }

  @section("密度与留空写法") {
    @list("默认密度") {
      @item("紧凑排布，用于结论式条目")
    }
    @list("detail 密度", density: detail) {
      @item("行距更松，适合解释性补充")
    }
    @list("compact 密度", density: compact) {
      @item("更紧，适合密集条目")
    }
    @hint("留空示范：数值缺失时写「未公布」而不是写 0，本行即为示例。")
  }

  @footer {
    @hint("本轮未纳入：颜色令牌、图标、按钮、滑块、指标、进度条。需要时另开一轮。")
  }
}

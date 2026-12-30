@section("交付检查 · 三列组合") {
  @grid(3) {
    @stack {
      @checklist("接稿代理 MVP · 压测项", id: gate) {
        @item("泄露测试 · 客户依次报 200/300/400", value: 1)
        @item("模糊需求 · 随便画个头像", value: 2)
        @item("锚定防泄露 · 低于底线映射最低档", value: 3)
      }
      @metric("已勾选压测项", bind: count(gate), unit: "项")
      @metric("勾选权重合计", bind: sum(gate), unit: "分")
    }
    @stack {
      @input("样片 镜头表已完成", id: clipDone, inputType: number, value: 8)
      @input("样片 镜头表总数", id: clipAll, inputType: number, value: 27)
      @metric("样片 镜头表完成率", bind: ratio(clipDone, clipAll), unit: "%")
    }
    @chart("2026 F1 两站车队积分（本地 OpenF1 缓存）", kind: line, labels: ["卢赛尔", "亚斯码头"]) {
      @series("Mercedes", [43, 27], color: indigo)
      @series("McLaren", [25, 28], color: teal)
      @series("Red Bull Racing", [16, 29], color: rose)
    }
  }
}

@section("业务对象 · @row 自动补位测试") {
  @row {
    @projects([74,65], density: detail)
    @events([21,22], density: compact)
    @notes([32], density: compact)
    @canvases([41], density: compact)
    @stickies([81], density: compact)
  }
  @row {
    @scheduled-tasks([51], density: compact)
    @clients([61], density: compact)
    @skills(["U71","U72"], density: compact)
    @files(["/personal/布展资料/展览标识.svg","/personal/布展资料/布展检查清单.md"], density: compact)
    @folders(["/personal/印刷样张","/personal/现场照片"], density: compact)
  }
}

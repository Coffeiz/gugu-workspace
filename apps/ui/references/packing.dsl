@state(mode: a)
@stack {
  @section("展陈执行计划") {
    @grid(2) {
      @checklist("布展检查项", id: gate) {
        @item("作品签收", value: 1)
        @item("展签安装", value: 2)
        @item("灯光校准", value: 3)
      }
      @stack {
        @metric("已勾选检查项", bind: count(gate), unit: "项")
        @metric("勾选权重合计", bind: sum(gate), unit: "分")
        @input("展品安装已完成", id: demoDone, inputType: number, value: 8)
        @input("展品安装总数", id: demoAll, inputType: number, value: 27)
        @metric("展品安装完成率", bind: ratio(demoDone, demoAll), unit: "%")
      }
      @chart("展厅每日客流", kind: line, labels: ["周六", "周日"]) {
        @series("主展厅", [43, 27], color: indigo)
        @series("影像厅", [25, 28], color: teal)
        @series("互动区", [16, 29], color: rose)
      }
    }
  }

  @section("执行资料与节点") {
    @switch("视角", state: mode) {
      @option("对象总览", id: a) {
        @grid(2) {
          @projects([14,17], density: compact)
          @events([21,22], density: compact)
          @notes([32], density: compact)
          @canvases([41,42], density: compact)
          @stickies([81,82], density: compact)
          @scheduled-tasks([51,52], density: compact)
          @clients([61,62], density: compact)
          @skills(["U71","U72"], density: compact)
          @files(["/personal/布展资料/展览标识.svg","/personal/布展资料/branding-guide.pdf"], density: compact)
          @folders(["/personal/印刷样张","/personal/现场照片"], density: compact)
        }
      }
      @option("到期时间轴", id: b) {
        @timeline("未来 120 天到期 · 最近 3 项", orientation: horizontal) {
          @item("动画剪辑 · 交付截止", when: "2026-12-31", detail: "项目 14 · 日程 21")
          @item("demo 分镜脚本 交付截止", when: "2027-02-14", detail: "项目 17 · 日程 22")
          @item("编程数学三个月", when: "2027-03-10", detail: "项目 74")
        }
      }
    }
  }
}

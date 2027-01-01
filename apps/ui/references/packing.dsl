@state(mode: a)
@stack {
  @section("交付检查 · 计数 / 权重 / 换算") {
    @grid(2) {
      @checklist("动画剪辑 · 交付前检查项", id: gate) {
        @item("素材确认", value: 1)
        @item("剪辑制作", value: 2)
        @item("交付与修改", value: 3)
      }
      @stack {
        @metric("已勾选检查项", bind: count(gate), unit: "项")
        @metric("勾选权重合计", bind: sum(gate), unit: "分")
        @input("demo 镜头表已完成", id: demoDone, inputType: number, value: 8)
        @input("demo 镜头表总数", id: demoAll, inputType: number, value: 27)
        @metric("demo 镜头表完成率", bind: ratio(demoDone, demoAll), unit: "%")
      }
      @chart("2026 F1 两站车队积分", kind: line, labels: ["卢赛尔", "亚斯码头"]) {
        @series("Mercedes", [43, 27], color: indigo)
        @series("McLaren", [25, 28], color: teal)
        @series("Red Bull Racing", [16, 29], color: rose)
      }
    }
  }

  @section("业务对象 · 视角切换") {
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
        @timeline("未来 120 天到期 · 最近 3 项") {
          @item("动画剪辑 · 交付截止", when: "2026-12-31", detail: "项目 14 · 日程 21")
          @item("demo 分镜脚本 交付截止", when: "2027-02-14", detail: "项目 17 · 日程 22")
          @item("编程数学三个月", when: "2027-03-10", detail: "项目 74")
        }
      }
    }
  }
}

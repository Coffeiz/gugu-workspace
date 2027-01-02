@section("短片交付检查") {
  @grid(2) {
    @stack {
      @checklist("终版验收", id: gate) {
        @item("确认片头署名及授权范围", value: 1)
        @item("逐镜检查字幕与声音同步", value: 2)
        @item("归档母版和审片文件", value: 3)
      }
      @metric("已通过检查", bind: count(gate), unit: "项")
      @metric("勾选权重合计", bind: sum(gate), unit: "分")
    }
    @stack {
      @input("样片 镜头表已完成", id: clipDone, inputType: number, value: 8)
      @input("样片 镜头表总数", id: clipAll, inputType: number, value: 27)
      @metric("样片 镜头表完成率", bind: ratio(clipDone, clipAll), unit: "%")
    }
    @chart("各组剪辑工时", span: 2, kind: line, labels: ["粗剪", "精剪"]) {
      @series("访谈组", [43, 27], color: indigo)
      @series("外景组", [25, 28], color: teal)
      @series("后期组", [16, 29], color: rose)
    }
  }
}

@section("相关项目与素材") {
  @grid(2) {
    @projects([74,65], density: detail)
    @events([21,22], density: compact)
    @notes([32], density: compact)
    @canvases([41], density: compact)
    @stickies([81], density: compact)
    @scheduled-tasks([51], density: compact)
    @clients([61], density: compact)
    @skills(["U71","U72"], density: compact)
    @files(["/personal/布展资料/展览标识.svg","/personal/布展资料/布展检查清单.md"], density: compact)
    @folders(["/personal/印刷样张","/personal/现场照片"], density: compact)
  }
}

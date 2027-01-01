@title("本周交付分析", size: xl, weight: bold)
@text("本周共交付 **18 件**。印刷组完成 11 件，装裱组完成 7 件。")
@grid(2) {
  @chart("累计交付", kind: line, compact: true, unit: "件", color: teal) {
    @point("周一", 2)
    @point("周二", 5)
    @point("周三", 6)
    @point("周四", 10)
    @point("周五", 11)
    @point("周六", 15)
    @point("周日", 18)
  }
  @chart("每日交付", kind: bar, compact: true, unit: "件", color: indigo) {
    @point("周一", 2)
    @point("周二", 3)
    @point("周三", 1)
    @point("周四", 4)
    @point("周五", 1)
    @point("周六", 4)
    @point("周日", 3)
  }
}
@section("班组进度") {
  @grid(2) {
    @chart("分组累计", kind: line, labels: [周一,周二,周三,周四,周五,周六,周日], unit: "件") {
      @series("印刷", [1,3,4,6,7,9,11], color: teal)
      @series("装裱", [1,2,2,4,4,6,7], color: indigo)
    }
    @chart("分组日交付", kind: bar, labels: [周一,周二,周三,周四,周五,周六,周日], unit: "件") {
      @series("印刷", [1,2,1,2,1,2,2], color: teal)
      @series("装裱", [1,1,0,2,0,2,1], color: indigo)
    }
  }
}
@grid(2) {
  @chart("交付构成", kind: pie, unit: "件") {
    @point("作品选片", 8, color: teal)
    @point("展签校对", 6, color: indigo)
    @point("装裱交接", 4, color: amber)
  }
  @stack {
    @slider("最低日交付量", id: limit, min: 1, max: 5, value: 3)
    @chart("达标日期", kind: bar, compact: true, filter: gte(limit), unit: "件", color: sky) {
      @point("周一", 2)
      @point("周二", 3)
      @point("周三", 1)
      @point("周四", 4)
      @point("周五", 1)
      @point("周六", 4)
      @point("周日", 3)
    }
    @hint("拖动滑块，查看达到交付目标的日期。")
  }
}
@collapse("查看两组复核记录") {
  @grid(2) {
    @chart("抽样复核率", kind: line, compact: true, labels: [周一,周三,周五], unit: "%") {
      @series("印刷", [60,80,100], color: teal)
      @series("装裱", [50,null,90], color: indigo)
    }
    @chart("复核用时", kind: bar, compact: true, labels: [周一,周三,周五], unit: "分钟") {
      @series("印刷", [32,18,12], color: teal)
      @series("装裱", [26,null,16], color: indigo)
    }
  }
  @hint("装裱组周三未抽样。")
}

@row {
  @badge("校样中", color: teal)
  @hint("海岸线摄影展 · 第三周")
}
@title("布展交付简报", size: xl, weight: bold)
@text("已完成 **18 / 24 项**。入口主视觉进入第二轮校样，剩下的 6 项需要在==周五 16:00 前==确认。")
@progress("本周完成率", 75, unit: "%", color: teal)
@quote("保留海面上的那一点暖光。观众走进展厅时，应该先看到远处的灯塔，再注意到岸边的人。", source: "小北 · 策展人", color: teal)
@grid(2) {
  @section("交付清单") {
    @item("展签校对", detail: "核对作品名、拍摄时间和摄影师署名")
    @item("导览折页", detail: "复核折线与裁切位置")
    @item("入口海报", detail: "按策展意见调整暗部层次")
  }
  @section("印刷交接") {
    @row {
      @highlight("已确认", color: teal)
      @text("纸张与尺寸")
    }
    @text("请将 *最终选片* 上传到 `Print_V3`，旧版 ~~Print_V2~~ 已停用。")
    @text("[查看交付检查](https://example.org/delivery)")
    @collapse("查看印刷备注") {
      @callout(icon: clock, color: warning) {
        @text("周五 16:00 前确认最终文件。")
      }
    }
  }
}
@divider
@hint("更新于周四 15:00 · 展陈设计组")

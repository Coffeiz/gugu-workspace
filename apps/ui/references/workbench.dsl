@state(more: false, mode: a)
@stack {
  @hero {
    @svg(alt: "山海日落") {
      <svg viewBox="0 0 800 300">
        <defs>
          <linearGradient id="dusk" x2="0" y2="1">
            <stop stop-color="token:indigo"/>
            <stop offset=".7" stop-color="token:lavender"/>
            <stop offset="1" stop-color="#f9d5b9"/>
          </linearGradient>
          <linearGradient id="sea" x2="0" y2="1">
            <stop stop-color="#c9acc1"/>
            <stop offset="1" stop-color="#5275a4"/>
          </linearGradient>
        </defs>
        <rect width="800" height="214" fill="url(#dusk)"/>
        <circle cx="405" cy="156" r="55" fill="#ffda93"/>
        <path d="M0 178L94 134 180 168 288 105 367 171 458 114 553 163 645 119 753 171 800 146V214H0Z" fill="#9484aa"/>
        <path d="M0 209L88 167 173 201 278 151 354 203 480 158 579 195 666 156 800 204V214H0Z" fill="#56799d"/>
        <rect y="210" width="800" height="90" fill="url(#sea)"/>
        <path d="M389 216h32m-49 8h68m-58 8h42m-16 8h15" stroke="#ffe1b4" stroke-width="2" stroke-linecap="round"/>
        <path d="M198 94q8-9 16 0 8-9 16 0m305-15q6-7 12 0 6-7 12 0" stroke="#fff" opacity=".7" fill="none"/>
      </svg>
    }
    @title("咕咕 · 个人工作台", size: xl, weight: bold)
    @hint("2026-12-30 · 进行中 7 个项目 · 未来 120 天内 10 项到期")
    @row {
      @badge(label: "进行中", color: teal)
      @badge(label: "临近截止", color: amber)
    }
  }
  @section(项目总览) {
    @grid(2) {
      @metric(label: "项目总数", value: 72, unit: "个")
      @metric(label: "进行中", value: 7, unit: "个")
      @metric(label: "120 天内到期", value: 10, unit: "项")
      @metric(label: "启用定时任务", value: 6, unit: "个")
    }
  }
  @grid(2) {
    @stack {
      @section(label: "重点对象 · 详情卡") {
        @grid(2) {
          @project(11)
          @project(12)
          @event(21)
          @event(22)
        }
      }
    }
    @stack {
      @section(label: "次要对象 · 紧凑列表") {
        @projects([13], density: compact)
        @notes([31], density: compact)
        @canvases([41], density: compact)
      }
    }
  }
  @section(label: "多项目进度概览") {
    @project(14)
    @project(15)
    @project(16)
    @project(17)
  }
  @section(label: "跨类型业务组合") {
    @grid(2) {
      @stack {
        @note(32)
        @sticky(81)
        @canvas(42)
      }
      @stack {
        @scheduled-task(51)
        @scheduled-task(52)
      }
      @stack {
        @client(61)
        @clients([62], density: compact)
        @skill("U71")
        @skills(["U72","U73"], density: compact)
      }
    }
  }
  @section(label: "文件与文件夹") {
    @grid(2) {
      @stack {
        @file("/personal/布展资料/展览标识.svg")
        @files(["/personal/布展资料/branding-guide.pdf","/personal/布展资料/布展检查清单.md"], density: compact)
      }
      @stack {
        @folder("/personal/印刷样张")
        @folders(["/personal/现场照片"], density: compact)
      }
    }
  }
  @section(label: "交互看板") {
    @switch(label: "视图", state: mode) {
      @option(id: a, label: "总览") {
        @stack {
          @progress(label: "编程数学第0段", value: 12, max: 24, unit: "条", color: info)
          @chart(kind: bar, label: "车队积分", unit: "分", color: sky) {
            @point(label: "Mercedes", value: 43)
            @point(label: "McLaren", value: 25)
          }
        }
      }
      @option(id: b, label: "明细") {
        @slider(id: ptsW, label: "积分权重", min: 0, max: 10, value: 5)
        @metric(label: "当前权重", value: 5, unit: "分", bind: ptsW)
        @input(id: budget, label: "顾客预算元", inputType: number, value: 200)
        @input(id: minPrice, label: "最低档价元", inputType: number, value: 450)
        @metric(label: "预算占最低档比", unit: "%", bind: ratio(budget, minPrice))
        @checklist(id: reqFields, label: "头像类必填字段") {
          @item(label: "尺寸")
          @item(label: "用途")
          @item(label: "是否商用")
        }
        @metric(label: "已确认必填项", value: 0, unit: "项", bind: count(reqFields))
      }
    }
    @slider(id: lapGate, label: "最快圈门槛", min: 85, max: 90, value: 87, color: teal)
    @metric(label: "门槛内车手", value: 5, unit: "位", bind: count(gateList))
    @list(id: gateList, label: "门槛内最快圈", filter: lte(lapGate)) {
      @item(label: "Ari NORTH", detail: "Mercedes", value: 85.407)
      @item(label: "Bo SOUTH", detail: "Red Bull Racing", value: 86.142)
      @item(label: "Lin WEST", detail: "McLaren", value: 86.171)
      @item(label: "Lee EAST", detail: "Mercedes", value: 86.444)
    }
  }
  @section(图表配色) {
    @grid(2) {
      @chart(kind: line, label: "每周进度", labels: [周一,周二,周三]) {
        @series(label: "计划", values: [8,12,16], color: indigo)
        @series(label: "实际", values: [6,11,15], color: amber)
      }
      @chart(kind: bar, label: "印刷数量", labels: [首批,加印]) {
        @series(label: "手册", values: [80,40], color: teal)
        @series(label: "海报", values: [50,30], color: rose)
      }
    }
    @slider(id: pieces, label: "最少件数", min: 0, max: 6, value: 0, color: lavender)
    @chart(kind: pie, label: "交付构成", filter: gte(pieces)) {
      @point(label: "样张", value: 2, color: rose)
      @point(label: "手册", value: 6, color: teal)
      @point(label: "海报", value: 5, color: info)
      @point(label: "展签", value: 4)
    }
  }
  @section(label: "更多") {
    @button(label: "展开更多", toggle: more)
    @stack(when: "more:true") {
      @timeline("到期时间轴", orientation: vertical) {
        @item(when: "2026-12-31", label: "动画剪辑交付截止", detail: "项目 14 / 日程 21")
        @item(when: "2027-01-01", label: "示例一 截止", detail: "项目 70")
        @item(when: "2027-02-14", label: "示例二 分镜脚本", detail: "项目 15 / 日程 22")
      }
    }
  }
}

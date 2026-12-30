@state(mode: a)
@stack {
  @hero {
    @svg(alt: "山海日落封面") {
      <svg viewBox="0 0 800 300" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="gSky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="token:indigo"/>
            <stop offset="36%" stop-color="token:lavender"/>
            <stop offset="66%" stop-color="token:rose"/>
            <stop offset="100%" stop-color="token:amber"/>
          </linearGradient>
          <linearGradient id="gSun" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="token:amber"/>
            <stop offset="100%" stop-color="token:rose"/>
          </linearGradient>
          <linearGradient id="gSea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="token:rose"/>
            <stop offset="100%" stop-color="token:indigo"/>
          </linearGradient>
          <linearGradient id="gFar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="token:lavender"/>
            <stop offset="100%" stop-color="token:indigo"/>
          </linearGradient>
          <linearGradient id="gNear" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="token:indigo"/>
            <stop offset="100%" stop-color="token:teal"/>
          </linearGradient>
        </defs>
        <rect width="800" height="300" fill="url(#gSky)"/>
        <circle cx="400" cy="184" r="64" fill="url(#gSun)"/>
        <circle cx="400" cy="184" r="64" fill="token:amber" opacity="0.22"/>
        <g fill="token:primary" opacity="0.28">
          <circle cx="92" cy="46" r="1.7"/>
          <circle cx="188" cy="78" r="1.2"/>
          <circle cx="288" cy="36" r="1.9"/>
          <circle cx="514" cy="60" r="1.4"/>
          <circle cx="610" cy="32" r="1.7"/>
          <circle cx="704" cy="84" r="1.3"/>
          <circle cx="652" cy="114" r="1.5"/>
        </g>
        <path d="M0 226 L96 168 L176 206 L268 152 L356 204 L452 158 L540 202 L636 162 L722 208 L800 180 L800 300 L0 300 Z" fill="url(#gFar)" opacity="0.55"/>
        <path d="M0 250 L88 212 L170 244 L252 200 L330 242 L418 198 L510 240 L596 202 L680 246 L800 214 L800 300 L0 300 Z" fill="url(#gNear)" opacity="0.9"/>
        <rect x="0" y="246" width="800" height="54" fill="url(#gSea)" opacity="0.85"/>
        <g fill="token:amber" opacity="0.5">
          <rect x="386" y="252" width="28" height="3" rx="1.5"/>
          <rect x="374" y="260" width="52" height="3" rx="1.5"/>
          <rect x="390" y="268" width="20" height="3" rx="1.5"/>
          <rect x="366" y="276" width="68" height="3" rx="1.5"/>
        </g>
        <g stroke="token:teal" stroke-width="1.6" fill="none" opacity="0.85">
          <path d="M292 98 q7 -9 14 0 q7 -9 14 0"/>
          <path d="M466 78 q6 -8 12 0 q6 -8 12 0"/>
        </g>
      </svg>
    }
    @text("咕咕 · 个人工作台", size: xl, weight: bold)
    @text("2026-12-30 · 进行中 7 个项目 · 未来 120 天 10 项到期", variant: hint)
    @badge("进行中", color: teal)
    @badge("临近截止", color: warning)
  }
  @section("项目总览") {
    @grid(4) {
      @metric("项目总数", 72, unit: "个")
      @metric("进行中", 7, unit: "个")
      @metric("待开始", 6, unit: "个")
      @metric("已完成", 59, unit: "个")
    }
  }
  @split("60:40") {
    @primary {
      @section("重点项目 · 阶段与待办") {
        @grid(2) {
          @project(74, density: detail)
          @project(65, density: detail)
          @project(79, density: detail)
        }
        @progress("编程数学 · 第0段 W1-4", 12, max: 24, unit: "条", color: info)
        @progress("咕咕 Desktop · 上线验收", 0, max: 8, unit: "条", color: warning)
        @progress("2027小祥 · 镜头表", 8, max: 27, unit: "条", color: success)
      }
    }
    @secondary {
      @section("状态与到期") {
        @chart("项目状态分布", kind: pie) {
          @point("进行中", 7, color: teal)
          @point("待开始", 6, color: amber)
          @point("已完成", 59, color: indigo)
        }
        @ring("重点 5 项目待办完成率", 24, max: 100, unit: "%", color: teal)
        @timeline("未来 120 天到期") {
          @item("动画剪辑 · 交付截止", when: "2026-12-31", detail: "项目 78 · 日程 107")
          @item("咕咕 Desktop", when: "2026-12-31", detail: "项目 65")
          @item("动画 分镜脚本", when: "2027-02-14", detail: "项目 79 · 日程 108")
          @item("编程数学三个月", when: "2027-03-10", detail: "项目 74")
        }
      }
    }
  }
  @section("业务对象") {
    @grid(4) {
      @stack {
        @section("日程与笔记") {
          @events([21,22], density: compact)
          @notes([31,32], density: compact)
        }
      }
      @stack {
        @section("画布与便签") {
          @canvases([41,42], density: compact)
          @stickies([81,82], density: compact)
        }
      }
      @stack {
        @section("任务与技能") {
          @scheduled-tasks([51,52], density: compact)
          @skills(["U71","U72"], density: compact)
        }
      }
      @stack {
        @section("联系人与文件") {
          @clients([61,62], density: compact)
          @files(["/personal/展览标识.svg","/personal/branding-guide.pdf","/personal/布展检查单.md"], density: detail)
          @folders(["/personal/印刷样张","/personal/现场照片"], density: compact)
        }
      }
    }
  }
  @section("交互看板 · 待办完成率") {
    @grid(2) {
      @stack {
        @slider("完成率下限（%）", id: thr, min: 0, max: 100, value: 24, color: info)
        @metric("当前阈值", bind: thr, unit: "%")
        @list("项目完成率 ≥ 阈值", id: rows, filter: gte(thr)) {
          @item("咕咕 Desktop", value: 43)
          @item("2027小祥动画", value: 34)
          @item("编程数学三个月", value: 24)
          @item("接稿代理 MVP", value: 8)
        }
        @metric("达标项目数", bind: count(rows), unit: "个")
      }
      @stack {
        @chart("各项目待办完成率（≥ 阈值）", kind: bar, filter: gte(thr)) {
          @point("咕咕 Desktop", 43)
          @point("2027小祥动画", 34)
          @point("编程数学三个月", 24)
          @point("接稿代理 MVP", 8)
        }
        @input("动画 镜头表已完成", id: shotsDone, inputType: number, value: 8)
        @input("动画 镜头表总数", id: shotsAll, inputType: number, value: 27)
        @metric("动画 镜头表完成率", bind: ratio(shotsDone, shotsAll), unit: "%")
        @switch("视图", state: mode) {
          @option("概览", id: a) {
            @metric("进行中项目", 7, unit: "个")
          }
          @option("明细", id: b) {
            @metric("已完成项目", 59, unit: "个")
          }
        }
      }
    }
  }
  @collapse("查看流水线示意图") {
    @svg(alt: "接稿代理流程示意") {
      <svg viewBox="0 0 800 290" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <marker id="ar" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto">
            <path d="M0 0 L7 3 L0 6 Z" fill="token:teal"/>
          </marker>
        </defs>
        <rect x="21" y="40" width="150" height="92" rx="12" fill="none" stroke="token:lavender" stroke-width="1.5" stroke-dasharray="6 5"/>
        <text x="21" y="32" fill="token:primary" font-size="12">硬约束 · 档位与底线</text>
        <rect x="325" y="40" width="150" height="92" rx="12" fill="none" stroke="token:lavender" stroke-width="1.5" stroke-dasharray="6 5"/>
        <text x="325" y="32" fill="token:primary" font-size="12">硬约束 · 报价不可协商</text>
        <g fill="token:soft" stroke="token:teal" stroke-width="1.4">
          <rect x="33" y="52" width="126" height="68" rx="10"/>
          <rect x="185" y="52" width="126" height="68" rx="10"/>
          <rect x="337" y="52" width="126" height="68" rx="10"/>
          <rect x="489" y="52" width="126" height="68" rx="10"/>
          <rect x="641" y="52" width="126" height="68" rx="10"/>
        </g>
        <g fill="token:primary" font-size="12" text-anchor="middle">
          <text x="96" y="80">数据模型</text>
          <text x="96" y="98">与档位表</text>
          <text x="248" y="80">画师侧</text>
          <text x="248" y="98">建档</text>
          <text x="400" y="80">对外代理</text>
          <text x="400" y="98">报价挂单</text>
          <text x="552" y="80">邮件与</text>
          <text x="552" y="98">画师拍板</text>
          <text x="704" y="80">联调</text>
          <text x="704" y="98">与压测</text>
        </g>
        <g stroke="token:teal" stroke-width="1.8" fill="none" marker-end="url(#ar)">
          <path d="M159 86 H181"/>
          <path d="M311 86 H333"/>
          <path d="M463 86 H485"/>
          <path d="M615 86 H637"/>
        </g>
        <g fill="token:soft" stroke="token:indigo" stroke-width="1.4">
          <rect x="446" y="176" width="290" height="42" rx="10"/>
          <rect x="446" y="232" width="290" height="42" rx="10"/>
        </g>
        <g fill="token:primary" font-size="12" text-anchor="middle">
          <text x="591" y="202">泄露测试 · 客户依次报 200/300/400</text>
          <text x="591" y="258">模糊需求测试 · 随便画个头像</text>
        </g>
        <g stroke="token:indigo" stroke-width="1.8" fill="none" marker-end="url(#ar)">
          <path d="M704 120 V150 H591 V173"/>
          <path d="M591 218 V229"/>
        </g>
      </svg>
    }
    @text("阶段名与两条压测待办均取自项目 76「接稿代理 MVP」；报价与档位为代码层硬约束，摘要注明商业假设尚未验证。", variant: hint)
  }
}

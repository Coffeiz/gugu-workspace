export const home = {
  "zh-CN": {
    "demo": {
      "eventTitle": "{project} · 方案评审",
      "schedule": "把笔记里的「{event}」排进日历",
      "scheduled": "已把「{event}」安排在 {date}。",
      "deadline": "把「{project}」的截止日改到评审当天",
      "deadlineSet": "已把「{project}」的截止日改为 {date}。",
      "createEvent": "新建日历事件",
      "updateProject": "更新项目"
    },
    "review": {
      "ask": "提出修改",
      "prompt": "根据全文，把这句扩成逐项验收单。写清怎么测、怎样算通过，还有素材没到怎么办。",
      "revision": "### 交付包\n\n周五 15:00 前，把中文、英文首页的预览链接放在同一份评审笔记顶部。每个版本附手机和桌面截图各一张，注明稿号。只交预览，不发布。\n\n### 逐项验收\n\n| 检查项 | 操作 | 通过标准 |\n| --- | --- | --- |\n| 旧包装入口 | 用手机扫一包旧包装上的二维码，核对跳转地址 | 原地址仍可访问，改版稿沿用该地址 |\n| 到店路线 | 在两种语言的预览页分别点击门店入口 | 地图落在河畔店，首屏营业时间与店长确认的一致 |\n| 移动端裁切 | 在窄屏手机与桌面上对照门店图 | 右侧招牌完整，按钮不遮挡字标 |\n| 礼盒询价 | 依次点击两款包装的询价按钮 | 打开邮件草稿，主题注明礼盒款式，不显示价格或未获批的表单 |\n\n### 素材未齐时\n\n- 周三未收到夜景图，先用已授权的日景图，复查招牌裁切后照常送审。\n- 英文标题未定稿，在英文预览旁标注「待品牌方确认」，不按最终文案验收。\n- 地图或营业时间未核实，列为上线前阻塞项。视频另行报价，不计入本轮交付。",
      "tool": "修改文件",
      "reply": "已把第 02 节扩成验收单，补了旧包装扫码、地图定位、礼盒询价和夜景照片延期的处理办法。其他章节保留原样。"
    }
  },
  "ja-JP": {
    "demo": {
      "eventTitle": "{project}・案のレビュー",
      "schedule": "ノートの「{event}」を予定に入れて",
      "scheduled": "「{event}」を {date} に追加しました。",
      "deadline": "「{project}」の締め切りをレビュー当日に変更して",
      "deadlineSet": "「{project}」の締め切りを {date} に変更しました。",
      "createEvent": "予定を作成",
      "updateProject": "プロジェクトを更新"
    },
    "review": {
      "ask": "修正を依頼",
      "prompt": "全文を踏まえて検収表に展開して。確認手順、合格条件、素材が遅れた場合の対応も入れて。",
      "revision": "### 提出物\n\n金曜15時までに中国語版と英語版のプレビューを議事録の冒頭に掲載。各言語のスマホとパソコンの画面に版番号を付けて添付する。公開はしない。\n\n### 検収表\n\n| 項目 | 手順 | 合格条件 |\n| --- | --- | --- |\n| QRコード | 古い袋をスマホで読み取る | 既存のURLが有効で改修後の予定と一致 |\n| 店舗案内 | 両言語で地図を開く | 川沿い店を示し、営業時間が店長の回答と一致 |\n| 写真 | 狭い画面とパソコンで比較 | 右側の看板が見え、ボタンがロゴに重ならない |\n| ギフト | 両方の箱から問い合わせる | 件名に商品名が入り、価格と未承認フォームは表示されない |\n\n### 素材が届かない場合\n\n- 夜景が水曜に届かなければ許諾済みの昼の写真を使い、看板の位置を再確認する。\n- 英語の見出しは承認まで確認中と明記する。\n- 地図や営業時間が未確認なら公開を保留。動画は別途見積もる。",
      "tool": "ファイルを編集",
      "reply": "第02節に旧パッケージのQRコード、地図、ギフトの問い合わせ、写真の代替案をまとめました。他の節はそのままです。"
    }
  },
  "en-US": {
    "demo": {
      "eventTitle": "{project} · Design review",
      "schedule": "Schedule “{event}” from the note",
      "scheduled": "Scheduled “{event}” for {date}.",
      "deadline": "Set the deadline for “{project}” to the review date",
      "deadlineSet": "Set the deadline for “{project}” to {date}.",
      "createEvent": "Create calendar event",
      "updateProject": "Update project"
    },
    "review": {
      "ask": "Suggest edits",
      "prompt": "Use the full brief to expand this into acceptance checks. Include steps, pass criteria and a plan for late assets.",
      "revision": "### Review package\n\nBefore Friday at 3 pm, add Chinese and English preview links to the review notes. Attach a mobile and desktop screenshot for each language with the draft number. Keep the live site unchanged.\n\n### Acceptance checks\n\n| Check | Steps | Pass criteria |\n| --- | --- | --- |\n| Existing QR | Scan a bag from the previous batch | Original URL works and matches the planned destination |\n| Directions | Open the map in each language | Pin lands on Riverside. Hours match the manager’s record |\n| Image crop | Compare narrow mobile and desktop views | Sign remains visible. Buttons clear the wordmark |\n| Gift enquiry | Try each gift box link | Mail draft names the box in its subject. No prices or unapproved form |\n\n### Missing assets\n\n- If the night photo misses Wednesday, use the licensed day shot and recheck the crop.\n- Flag the English headline as pending until the brand team approves it.\n- Unverified hours or directions block publication. Quote the video separately.",
      "tool": "Edit file",
      "reply": "Section 02 now covers the old QR code, directions, gift enquiries and the backup photo. The other sections are unchanged."
    }
  }
} as const

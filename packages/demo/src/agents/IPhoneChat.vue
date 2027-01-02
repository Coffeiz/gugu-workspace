<script setup lang="ts">
import { RiArrowLeftSLine, RiMoreFill, RiWifiFill, RiBatteryFill,
  RiAddCircleLine, RiEmotionLine, RiMicLine, RiAttachment2, RiVolumeUpLine,
  RiPhoneLine, RiMenuLine, RiImageLine, RiCameraLine, RiVidiconLine } from '@remixicon/vue'

defineProps<{
  channel: 'wechat' | 'qq' | 'feishu' | 'telegram'
  english: boolean
  japanese?: boolean
  title: string
  messages: readonly { id: string; mine?: boolean; text: string }[]
  time?: string
  avatar?: string
}>()
</script>

<template>
  <section class="iphone" :class="channel" :aria-label="title">
    <div class="screen">
      <header>
        <div class="status">
          <b>{{ time || '09:41' }}</b><i></i>
          <div><span class="signal"><s v-for="n in 4" :key="n" :style="{height:n*2+2+'px'}"/></span><RiWifiFill/><RiBatteryFill size="19"/></div>
        </div>
        <div class="contact">
          <RiArrowLeftSLine size="24"/>
          <strong>{{ title }}<small v-if="channel==='telegram'">bot</small></strong>
          <img v-if="channel==='telegram'" :src="avatar || '/brand/app-icon-light.svg'" alt="">
          <template v-else-if="channel==='qq'"><RiPhoneLine/><RiMenuLine/></template>
          <template v-else><RiVidiconLine v-if="channel==='feishu'"/><RiMoreFill/></template>
        </div>
      </header>
      <div class="log">
        <time>{{ channel==='telegram' ? (english?'Today':japanese?'今日':'今天') : time || '09:41' }}</time>
        <article v-for="m in messages" :key="m.id" :class="{ mine: m.mine }">
          <div v-if="channel!=='telegram'" class="avatar">
            <slot v-if="m.mine" name="self"><span>☕</span></slot>
            <img v-else :src="avatar || '/brand/app-icon-light.svg'" alt="">
          </div>
          <div class="message">{{ m.text }}<small v-if="channel==='telegram'">{{ time || '09:41' }} {{ m.mine?'✓✓':'' }}</small></div>
        </article>
      </div>
      <footer>
        <div class="input">
          <RiAttachment2 v-if="channel==='telegram'"/>
          <RiVolumeUpLine v-if="channel==='wechat'" class="voice"/>
          <div>{{ channel==='telegram' ? (english?'Message':japanese?'メッセージ':'消息') : channel==='feishu' ? (english?'Send a message…':'发送消息…') : '' }}</div>
          <RiMicLine v-if="channel==='telegram'"/>
          <template v-if="channel==='wechat'"><RiEmotionLine/><RiAddCircleLine/></template>
        </div>
        <div v-if="channel==='qq'||channel==='feishu'" class="tools">
          <RiMicLine/><RiImageLine/><RiCameraLine/><RiEmotionLine/><RiAddCircleLine/>
        </div>
      </footer>
    </div>
  </section>
</template>

<style scoped>
.iphone, .iphone * { box-sizing:border-box }
.status div svg:first-of-type { width:15px; height:15px }
.contact svg:not(:first-child) { width:19px;height:19px }
.tools svg,.input svg { width:21px;height:21px }
.iphone { width:302px; height:624px; padding:8px; border-radius:49px; background:#121212; color:#111;
  font:14px/1.43 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;
  box-shadow:0 0 0 1px #303134,0 0 0 3px #aca9a6,0 0 0 4px #585452,0 18px 34px #2b213540,inset 0 1px 2px #777;
  --chat:#ededed; --sent:#95ec69; --shape:6px; --photo:7px; --bar:#f8f8f8 }
.screen { display:flex; flex-direction:column; height:100%; background:var(--chat); border-radius:41px; overflow:hidden }
header { border-bottom:1px solid #0001 }
.status,.status div,.contact,.input,.tools { display:flex; align-items:center; justify-content:space-between }
.status { height:38px; padding:0 19px 0 27px; font-size:12px; position:relative }
.status div { gap:3px }
.signal { display:flex;align-items:end;gap:1px }
.signal s { background:currentColor; width:2.5px; border-radius:.6px }
.status i { position:absolute; left:50%; transform:translateX(-50%); width:86px; height:25px; border-radius:20px; background:black }
.contact { height:39px; padding:0 14px 3px 7px; position:relative; gap:12px; font-size:18px }
.contact strong { position:absolute; left:50%;transform:translateX(-50%);font-size:15px; text-align:center; white-space:nowrap }
.contact :first-child { margin-right:auto }
.contact img { width:30px; border-radius:50% }
.log { flex:1; padding:14px 10px; min-height:0; overflow:hidden }
time { display:block; width:max-content; margin:0 auto 15px; color:#929294; font-size:11px }
article { display:flex; gap:9px; margin-bottom:14px; animation:in var(--motion-hover-card, 260ms) ease-out }
.mine { flex-direction:row-reverse }
.avatar,.avatar img { width:32px; height:32px; border-radius:var(--photo); background:white }
.avatar span { background:linear-gradient(145deg,#e6b789,#986449);display:grid;place-items:center;height:100%;font-size:20px;border-radius:inherit }
.message { background:white; padding:8px 10px; border-radius:var(--shape); max-width:204px; white-space:pre-line; position:relative; overflow-wrap:anywhere }
.mine .message { background:var(--sent) }
.wechat .message:before { content:'';position:absolute;top:13px;left:-3px;background:inherit;width:7px;height:7px;transform:rotate(45deg) }
.wechat .mine .message:before { left:auto;right:-3px }
footer { background:var(--bar); padding:8px 10px 0; border-top:1px solid #0001; font-size:21px }
footer:after { content:''; display:block; margin:14px auto 6px; width:106px;height:4px; background:#171717; border-radius:4px }
.input { gap:7px }
.input div { background:white; border-radius:5px; flex:1; height:32px; padding:7px 10px; font-size:13px;color:#96999e }
.voice { border:1.5px solid; padding:1px; border-radius:50% }
.tools { margin:9px 4px 0 }
.qq { --chat:#f1f2f6; --sent:#1199ff; --shape:14px; --photo:50%; --bar:var(--chat) }
.qq .mine .message { color:white }
.qq .input div,.telegram .input div { border-radius:20px }
.feishu { --chat:white; --sent:#d9e9ff; --shape:10px; --photo:50%; --bar:white }
.feishu article:not(.mine) .message ,.feishu .input div { background:#f2f3f5 }
.feishu .contact strong { left:41px; transform:none }
.telegram { --chat:#e8f0fd; --sent:#dfffc9; --shape:15px; --bar:#eeeef5 }
.telegram .log { background:radial-gradient(ellipse at left bottom,#cbe5b1,transparent 60%),linear-gradient(145deg,#aeced8,#e5e7ba 55%,#9acdb6) }
.telegram .contact,.telegram .input { color:#087df4 }
.telegram strong { color:black; line-height:1.1 }
.telegram .message { max-width:232px }
.telegram article { margin-bottom:10px }
.telegram time { background:#42634a52; border-radius:16px; padding:2px 10px; color:white }
small { font-size:10px; color:#888; display:block; font-weight:400 }
.message small { text-align:right; margin-top:2px }
@keyframes in { from { opacity:0;transform:translateY(6px) } }
@media (prefers-reduced-motion: reduce) { article { animation:none } }
</style>

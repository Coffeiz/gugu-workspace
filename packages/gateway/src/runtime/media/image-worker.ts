import { Readable } from 'node:stream'
import { createInflate, crc32 } from 'node:zlib'

// Canvas 对损坏的 IDAT 可能返回空白像素。逐块核对 CRC 并流式验证解压后的扫描行。
async function verifyPng(bytes: Buffer, maxPixels: number) {
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  const channels = [1,0,3,1,2,0,4][bytes[25]!] ?? 0
  if (!channels || !width || !height || width * height > maxPixels || bytes[28]! > 1) throw Error()
  const bits = channels * bytes[24]!
  if (![1,2,4,8,16].includes(bytes[24]!)) throw Error()
  const passes = bytes[28] ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]]
  let expected = 0
  for (const [x,y,dx,dy] of passes) {
    if (width > x && height > y)
      expected += (1 + Math.ceil(Math.ceil((width-x)/dx)*bits/8)) * Math.ceil((height-y)/dy)
  }
  function* compressed() {
    for (let i = 8; i < bytes.length;) {
      const size = bytes.readUInt32BE(i)
      const end = i + 8 + size
      if (end + 4 > bytes.length || bytes.readUInt32BE(end) !== crc32(bytes.subarray(i+4,end))) throw Error()
      const type = bytes.toString('latin1',i+4,i+8)
      if (i === 8 && (type !== 'IHDR' || size !== 13)) throw Error()
      if (type === 'IDAT') yield bytes.subarray(i+8,end)
      if (type === 'IEND' && size === 0) return
      i = end + 4
    }
    throw Error()
  }
  const inflater = createInflate()
  const source = Readable.from(compressed())
  source.on('error', error => inflater.destroy(error))
  let length = 0
  for await (const part of source.pipe(inflater)) {
    length += part.length
    if (length > expected) throw Error()
  }
  if (length !== expected) throw Error()
}

import {createRequire} from 'node:module'

// 只在受限子进程内完整解码/绘制；不接受路径、URL或模型提供的Canvas操作。
try{
 if(!process.execArgv.includes('--max-old-space-size=64'))throw Error()
 const options=JSON.parse(process.argv[2]??'') as {original:boolean;maxPixels:number;maxOutputBytes:number;resizeToFit?:boolean;verify?:boolean}
 if(typeof options.original!=='boolean'||!Number.isSafeInteger(options.maxPixels)||options.maxPixels<1||options.maxPixels>64_000_000
  ||!Number.isSafeInteger(options.maxOutputBytes)||options.maxOutputBytes<1||options.maxOutputBytes>64*1024*1024)throw Error()
 const chunks:Buffer[]=[];let length=0
 const inputLimit = options.verify ? 100*1024*1024 : 64*1024*1024
 for await(const chunk of process.stdin){length+=chunk.length;if(length>inputLimit)throw Error();chunks.push(chunk)}
 const {loadImage,createCanvas}=createRequire(import.meta.url)('@napi-rs/canvas') as typeof import('@napi-rs/canvas')
 const bytes = Buffer.concat(chunks,length)
 chunks.length = 0
 try {
 if (options.verify) await verifyPng(bytes, options.maxPixels)
 const image=await loadImage(bytes),width=image.width,height=image.height
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>options.maxPixels)throw Error()
 // 首次真实draw触发像素解码；不能把头部尺寸当成可用图片返回。
 const canvas=createCanvas(width,height),context=canvas.getContext('2d')
 context.drawImage(image,0,0);context.getImageData(0,0,1,1)
 if(options.verify) process.stdout.end(JSON.stringify({valid:true}))
 else if(options.original){process.stdout.end(JSON.stringify({width,height,original:true})+'\n')}
 else{
  const limit=Math.min(8*1024*1024,options.maxOutputBytes)
  let scale=Math.min(1,3840/Math.max(width,height)),targetWidth=0,targetHeight=0
  let encoded:Buffer|undefined
  // 外部消息的多张预览共用字节预算。质量阶梯仍超限时按实际大小等比缩小。
  for(let round=0;round<(options.resizeToFit===true?4:1);round++){
   targetWidth=Math.max(1,Math.floor(width*scale));targetHeight=Math.max(1,Math.floor(height*scale))
   const target=createCanvas(targetWidth,targetHeight),out=target.getContext('2d')
   out.fillStyle='#ffffff';out.fillRect(0,0,targetWidth,targetHeight);out.drawImage(canvas,0,0,targetWidth,targetHeight)
   for(const quality of [85,75,65,55,45]){
    encoded=target.encodeSync('jpeg',quality)
    if(encoded.length<=limit)break
   }
   if(!encoded||encoded.length<=limit)break
   scale*=0.9*Math.sqrt(limit/encoded.length)
  }
  if(!encoded||encoded.length>Math.min(8*1024*1024,options.maxOutputBytes))throw Error()
  process.stdout.write(JSON.stringify({width:targetWidth,height:targetHeight,original:false})+'\n')
  process.stdout.end(encoded)
 }
 } catch (error) {
   if (!options.verify) throw error
   process.stdout.end(JSON.stringify({valid:false}))
 }
}catch{process.exitCode=1}

import {Router} from "./router.js"
const api=chrome.runtime
const media=navigator.mediaDevices
const signal=data=>api.sendMessage({target:"worker",...data}).catch(()=>{})
const delay=(ms)=>new Promise(resolve=>setTimeout(resolve,ms))
async function within(promise,ms=4000) {
  let timer
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("Audio device timed out. Check the connection.")),ms)
    })])
  } finally { clearTimeout(timer) }
}
function release(stream) { for (const t of stream.getTracks()) t.stop() }
const router=new Router({
  release,
  live:stream=>stream.active && stream.getAudioTracks().some(t=>t.readyState==="live"),
  warn:lost=>signal({lost,rows:router.rows()}),
  async capture(token,id) {
    const request=media.getUserMedia({video:false,audio:{mandatory:{
      chromeMediaSource:"tab",chromeMediaSourceId:token
    }}})
    let stream
    try { stream=await within(request) }
    catch(e) { request.then(release,()=>{}); throw e }
    const check=()=>enqueue({op:"check",id}).catch(()=>{})
    for(const t of stream.getAudioTracks()) t.addEventListener("ended",check)
    stream.addEventListener("inactive",check)
    return stream
  },
  async prepare(stream,device) {
    if (!AudioContext.prototype.setSinkId)
      throw Error("Update Chrome to a version supporting audio output selection.")
    const ctx=new AudioContext({latencyHint:"interactive",sinkId:{type:"none"}})
    let closed=false, broken=false
    try {
      const gain=ctx.createGain()
      gain.gain.value=0
      ctx.createMediaStreamSource(stream).connect(gain).connect(ctx.destination)
      await within(ctx.setSinkId(device))
      await within(ctx.resume())
      const ready=()=>!closed && !broken && ctx.state==="running" && ctx.sinkId===device
      if (!ready()) throw Error("Chrome could not activate that output.")
      function volume(v) {
        const a=gain.gain,now=ctx.currentTime
        a.cancelAndHoldAtTime(now)
        a.linearRampToValueAtTime(v,now+0.018)
      }
      const changed=()=>{
        if (!closed && !ready()) {
          broken=true
          gain.gain.cancelScheduledValues(0)
          gain.gain.value=0
          enqueue({op:"health"}).then(scan,scan)
        }
      }
      ctx.addEventListener("sinkchange",changed)
      ctx.addEventListener("statechange",changed)
      ctx.addEventListener("error",()=>{broken=true;changed()})
      return {ready,gain:volume,close(immediate=false) {
        if (closed) return
        closed=true
        if(immediate) { gain.disconnect(); ctx.close().catch(()=>{}) }
        else { volume(0); delay(35).then(()=>ctx.close()).catch(()=>{}) }
      }}
    } catch(e) { ctx.close().catch(()=>{}); throw e }
  }
})
let serial=Promise.resolve()
function enqueue(cmd) {
  const result=serial.then(()=>router.run(cmd))
  serial=result.then(rows=>{if (!["list","level"].includes(cmd.op)) signal({rows})},()=>{})
  return result
}
let timer, revision=0
async function scan() {
  const ticket=++revision
  clearTimeout(timer)
  if (!router.routes.size) return
  try {
    const outputs=(await within(media.enumerateDevices(),2000))
      .filter(d=>d.kind==="audiooutput" && d.deviceId)
    if (ticket!==revision) return
    await enqueue({op:"devices",devices:outputs.map(d=>d.deviceId)})
  } catch { /* a background document may not be allowed to enumerate */ }
  if (router.routes.size && router.reconnect && router.rows().some(r=>r.waiting))
    timer=setTimeout(scan,2000)
}
media.addEventListener("devicechange",scan)
api.onMessage.addListener((message,sender,reply)=>{
  if (message.target!=="engine" || sender.id!==api.id) return
  const cmd=message.cmd
  enqueue(cmd).then(rows=>{
    reply({rows})
    if(cmd.op==="settings" || cmd.op==="start" || cmd.op==="switch") scan()
  },e=>reply({error:e.message}))
  return true
})
// Extension offscreen pages only expose chrome.runtime. Preferences live in the worker.
api.sendMessage({target:"worker",op:"preferences"}).then(settings=>{
  if (typeof settings?.reconnect==="boolean") router.reconnect=settings.reconnect
}).catch(()=>{})

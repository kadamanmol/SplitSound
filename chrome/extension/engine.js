import {Router} from "./router.js"
const api=chrome.runtime
const media=navigator.mediaDevices
const signal=data=>api.sendMessage({target:"worker",...data}).catch(()=>{})
const fading=new WeakMap()
async function within(promise,ms=4000) {
  let timer
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error("Audio device timed out. Check the connection.")),ms)
    })])
  } finally { clearTimeout(timer) }
}
function release(stream) { fading.get(stream)?.(); for (const t of stream.getTracks()) t.stop() }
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
    const check=()=>execute({op:"check",id}).catch(()=>{})
    for(const t of stream.getAudioTracks()) t.addEventListener("ended",check)
    stream.addEventListener("inactive",check)
    return stream
  },
  async prepare(stream,device,job) {
    if (!AudioContext.prototype.setSinkId)
      throw Error("Update Chrome to a version supporting audio output selection.")
    const ctx=new AudioContext({latencyHint:"interactive",sinkId:{type:"none"}})
    let closed=false, broken=false
    let abort
    const cancelled=new Promise((_,reject)=>{abort=()=>reject(Error("Output request cancelled."))})
    job.abort=abort
    const stage=operation=>within(Promise.race([operation,cancelled]))
    try {
      const gain=ctx.createGain()
      gain.gain.value=0
      ctx.createMediaStreamSource(stream).connect(gain).connect(ctx.destination)
      await stage(ctx.setSinkId(device))
      await stage(ctx.resume())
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
          execute({op:"health"}).then(scan,scan)
        }
      }
      ctx.addEventListener("sinkchange",changed)
      ctx.addEventListener("statechange",changed)
      ctx.addEventListener("error",()=>{broken=true;changed()})
      return {ready,gain:volume,close(immediate=false) {
        if (closed) return
        closed=true
        fading.get(stream)?.()
        let timer
        const dispose=()=>{
          clearTimeout(timer)
          fading.delete(stream)
          gain.disconnect()
          ctx.close().catch(()=>{})
        }
        if(immediate) dispose()
        else {
          volume(0)
          fading.set(stream,dispose)
          timer=setTimeout(dispose,35)
        }
      }}
    } catch(e) { ctx.close().catch(()=>{}); throw e }
  }
})
// Fail closed until the worker confirms the stored setting.
router.reconnect=false
let preferenceVersion=0
let timer, revision=0, failures=0
let lastSummary=""
async function execute(cmd) {
  await router.run(cmd)
  const rows=router.rows()
  if (cmd.op!=="level" && cmd.op!=="list") {
    const key=JSON.stringify(rows.map(r=>[r.id,r.device,r.waiting]))
    if (key!==lastSummary) {
      lastSummary=key
      signal({rows})
    }
  }
  return rows
}
async function scan() {
  const ticket=++revision
  clearTimeout(timer)
  if (!router.routes.size) return
  try {
    const outputs=(await within(media.enumerateDevices(),2000))
      .filter(d=>d.kind==="audiooutput" && d.deviceId)
    if (ticket!==revision) return
    if (failures) signal({deviceError:false,rows:router.rows()})
    failures=0
    await execute({op:"devices",devices:outputs.map(d=>d.deviceId)})
  } catch {
    if (ticket!==revision) return
    if (!failures) signal({deviceError:true,rows:router.rows()})
    failures++
  }
  if (ticket!==revision || !router.routes.size) return
  if (failures) timer=setTimeout(scan,Math.min(30000,500*2**Math.min(failures,6)))
  else if (router.reconnect && router.rows().some(r=>r.waiting)) timer=setTimeout(scan,2000)
}
media.addEventListener("devicechange",scan)
api.onMessage.addListener((message,sender,reply)=>{
  if (message.target!=="engine" || sender.id!==api.id) return
  const cmd=message.cmd
  if (cmd.op==="settings") ++preferenceVersion
  execute(cmd).then(rows=>{
    const pending=[]
    for (const [id,job] of router.pending) {
      if (!router.routes.has(id)) pending.push({id,device:job.device,level:job.level,muted:job.muted})
    }
    reply({rows,pending,deviceError:failures>0 && rows.length>0})
    if (["settings","start","switch"].includes(cmd.op)) scan()
    if (!rows.length && (cmd.op==="stop" || cmd.op==="all")) {
      clearTimeout(timer)
      ++revision
      failures=0
    }
  },e=>reply({error:e.message}))
  return true
})
api.sendMessage({target:"worker",op:"preferences"}).then(settings=>{
  if (preferenceVersion===0 && typeof settings?.reconnect==="boolean") {
    router.reconnect=settings.reconnect
    if (router.reconnect && router.rows().some(r=>r.waiting)) scan()
  }
}).catch(()=>{})

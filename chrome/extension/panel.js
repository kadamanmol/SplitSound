const $=id=>document.getElementById(id)
const api=chrome.runtime
let tab,outputs=[],prefs={levels:{}},dirty=false,revision=0,scanId=0,retry,readError=false
const pending=new Map()
function failure(e) {
  $("error").textContent=e.message || "Unable to change the output. Try reopening the menu."
  $("error").hidden=false
}
async function send(op,data={}) {
  const result=await api.sendMessage({target:"worker",...data,op})
  if(!result || result.error) throw Error(result?.error || "Open the menu again.")
  return result
}
async function devices() {
  const attempt=++scanId
  clearTimeout(retry)
  try {
    const list=await navigator.mediaDevices.enumerateDevices()
    if (attempt!==scanId) return
    outputs=list.filter(d=>d.kind==="audiooutput" && d.deviceId &&
      !["default","communications"].includes(d.deviceId))
    readError=false
  } catch {
    if (attempt!==scanId) return
    outputs=[]
    readError=true
    retry=setTimeout(()=>devices().catch(failure),3000)
  }
  await refresh()
}
async function save(device,level) {
  const updated=await send("save",{device,level})
  if (updated.levels) prefs=updated
}
async function refresh() {
  const ticket=++revision
  const result=await send("list")
  if (ticket===revision) draw(result)
}
async function change(op,data={}) {
  const selecting=op==="start" || op==="switch"
  const ticket={}
  if (selecting) {
    pending.set(data.id,ticket)
    $("all").disabled=false
  }
  if (op==="stop") pending.delete(data.id)
  if (op==="all") pending.clear()
  $("error").hidden=true
  try {
    const result=await send(op,data)
    if (selecting && pending.get(data.id)===ticket) {
      const active=result.rows.find(r=>r.id===data.id && r.device===data.device)
      if (active) await save(active.device,active.level)
    }
  } catch(e) {
    if (!selecting || pending.get(data.id)===ticket) failure(e)
  } finally {
    if (pending.get(data.id)===ticket) pending.delete(data.id)
    await refresh().catch(failure)
  }
}
function card(row,opening) {
  const el=$("card").content.firstElementChild.cloneNode(true)
  const find=s=>el.querySelector(s)
  const id=row?.id ?? opening?.id ?? tab.id
  const starting=()=>!row && (opening || pending.has(id))
  find("h2").textContent=id===tab.id ? tab.title || "Current tab" : row?.title || "Tab "+id
  const label=row?.waiting ? "Waiting for " : "Playing through "
  find(".state").textContent=row ? label+row.label : opening ? "Connecting…" : "Following Chrome"
  const select=find("select"), slider=find("input"), mute=find(".mute"), choose=find(".choose")
  for(const [i,d] of outputs.entries()) select.add(new Option(d.label || "Output "+(i+1),d.deviceId))
  const desired=row?.device || opening?.device || prefs.last
  if(outputs.some(d=>d.deviceId===desired)) select.value=desired
  if(!outputs.length) {select.add(new Option("No named outputs",""));select.disabled=true}
  let muted=row?.muted ?? opening?.muted ?? false
  slider.value=Math.round(100*(row?.level ?? opening?.level ?? prefs.levels[select.value] ?? 0.65))
  const levels=()=>({id,level:Number(slider.value)/100,muted})
  function paint() {
    find("output").value=slider.value+"%"
    mute.textContent=muted ? "Unmute" : "Mute"
    mute.setAttribute("aria-pressed",String(muted))
    if (starting()) select.disabled=true
    choose.textContent=starting() ? "Connecting…" : !row ? "Route Tab" : row.waiting && select.value===row.device ? "Retry" : "Switch Output"
    choose.disabled=Boolean(starting()) || !select.value || Boolean(row && !row.waiting && select.value===row.device)
  }
  let sequence=0
  let confirmed={...levels()}
  async function adjust(update) {
    if (!row && !starting()) { paint();return }
    const ticket=++sequence
    try {
      const state=await send("level",{id,...update})
      if (ticket!==sequence) return
      const actual=state.rows.find(r=>r.id===id) ?? state.pending?.find(r=>r.id===id)
      if (!actual) throw Error("The tab is no longer routed.")
      confirmed={...confirmed,...actual}
      muted=confirmed.muted
      paint()
      return actual
    } catch(e) {
      if (ticket!==sequence) return
      muted=confirmed.muted
      slider.value=Math.round(confirmed.level*100)
      paint()
      failure(e)
      await refresh().catch(failure)
    }
  }
  select.onchange=()=>{
    if(!row) slider.value=Math.round((prefs.levels[select.value]??0.65)*100)
    paint()
  }
  // A change event can precede the response to its final input event.
  // Save only that response, never a rejected or superseded slider value.
  let edit
  slider.oninput=()=>{
    paint()
    const level=levels().level
    edit={level,result:adjust({level})}
    return edit.result
  }
  slider.onchange=async()=>{
    if (!row) return
    if (!edit || edit.level!==levels().level) slider.oninput()
    const current=edit
    const actual=await current.result
    if (current===edit && actual?.device===row.device && actual.level===current.level)
      await save(actual.device,actual.level).catch(failure)
  }
  mute.onclick=async()=>{
    if(!row && !starting()){ muted=!muted;paint();return }
    mute.disabled=true
    try { await adjust({muted:!muted}) } finally { mute.disabled=false }
  }
  choose.onclick=()=>{
    choose.disabled=true
    const device=select.value
    // Cap a live switch at the quieter of the two settings.
    const request=row ? {id,level:Math.min(levels().level,prefs.levels[device]??1)} : levels()
    const operation=change(row ? "switch" : "start",{
      ...request,device,label:select.selectedOptions[0].text
    })
    if (!row) {
      find(".stop").hidden=false
      find(".state").textContent="Connecting…"
      paint()
    }
    return operation
  }
  find(".stop").hidden=!row && !opening
  find(".stop").onclick=()=>change("stop",{id})
  paint()
  return el
}
function draw({rows,warning,deviceError,pending:jobs=[]}) {
  dirty=rows.some(r=>r.waiting)
  $("notice").hidden=!warning
  $("current").replaceChildren(card(rows.find(r=>r.id===tab.id),jobs.find(r=>r.id===tab.id)))
  const others=rows.filter(r=>r.id!==tab.id)
  const preparing=jobs.filter(r=>r.id!==tab.id)
  $("list").replaceChildren(...others.map(r=>card(r)),...preparing.map(r=>card(null,r)))
  $("others").hidden=!others.length && !preparing.length
  $("count").textContent=rows.length+" routed"
  $("all").disabled=!rows.length && !jobs.length && pending.size===0
  $("status").textContent=readError || deviceError ? "Device status unknown. Retrying. You can still mute or restore audio." : outputs.length ? "Using both apps? Restore Chrome in the Mac mixer before routing tabs." :
    "Choose Find speakers and headphones to allow device discovery."
}
async function init() {
  ;[tab]=await chrome.tabs.query({active:true,currentWindow:true})
  // A failed or slow enumeration must never hide the controls for existing routes.
  await refresh()
  const saved=await chrome.storage.local.get({remember:true,last:"",levels:{}}).catch(()=>null)
  prefs=saved?.remember ? saved : {levels:{}}
  navigator.mediaDevices.addEventListener("devicechange",()=>devices().catch(failure))
  api.onMessage.addListener((msg,sender)=>{
    if(sender.id!==api.id) return
    if(msg.target==="panel" && msg.settled!==undefined) {
      if(!pending.has(msg.settled)) refresh().catch(failure)
      return
    }
    if(msg.target!=="worker") return
    if (typeof msg.deviceError==="boolean") { refresh().catch(failure);return }
    if (!msg.rows) return
    if(msg.lost || msg.rows.some(r=>r.waiting) || dirty || msg.rows.length!==Number.parseInt($("count").textContent)) {
      dirty=msg.rows.some(r=>r.waiting)
      refresh().catch(failure)
    }
  })
  await devices()
}
$("devices").onclick=$("settings").onclick=()=>api.openOptionsPage()
$("dismiss").onclick=()=>change("dismiss")
$("all").onclick=()=>change("all")
init().catch(failure)

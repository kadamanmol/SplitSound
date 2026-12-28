const $=id=>document.getElementById(id)
const api=chrome.runtime
let tab,outputs=[],prefs={},busy=false,dirty=false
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
  outputs=(await navigator.mediaDevices.enumerateDevices()).filter(d=>
    d.kind==="audiooutput" && d.deviceId && !["default","communications"].includes(d.deviceId))
}
async function save(device,level) {
  const current=await chrome.storage.local.get({remember:true,levels:{}})
  if(!current.remember) return
  const levels={...current.levels,[device]:level}
  await chrome.storage.local.set({last:device,levels})
  prefs={...prefs,last:device,levels}
}
async function change(op,data={}) {
  if(busy) return
  busy=true
  $("error").hidden=true
  document.body.setAttribute("aria-busy","true")
  try {
    const result=await send(op,data)
    if(op==="start" || op==="switch") await save(data.device,data.level)
    draw(result)
  } catch(e) {
    failure(e)
    try {draw(await send("list"))}catch{}
  } finally {
    busy=false
    document.body.removeAttribute("aria-busy")
  }
}
function card(row) {
  const el=$("card").content.firstElementChild.cloneNode(true)
  const find=s=>el.querySelector(s)
  const id=row?.id ?? tab.id
  find("h2").textContent=id===tab.id ? tab.title || "Current tab" : row.title
  const label=row?.waiting ? "Waiting for " : "Playing through "
  find(".state").textContent=row ? label+row.label : "Following Chrome"
  const select=find("select"), slider=find("input"), mute=find(".mute"), choose=find(".choose")
  for(const [i,d] of outputs.entries()) select.add(new Option(d.label || "Output "+(i+1),d.deviceId))
  const desired=row?.device || prefs.last
  if(outputs.some(d=>d.deviceId===desired)) select.value=desired
  if(!outputs.length) {select.add(new Option("No named outputs",""));select.disabled=true}
  let muted=row?.muted || false
  slider.value=Math.round(100*(row?.level ?? prefs.levels[select.value] ?? 0.65))
  const levels=()=>({id,level:Number(slider.value)/100,muted})
  function paint() {
    find("output").value=slider.value+"%"
    mute.textContent=muted ? "Unmute" : "Mute"
    mute.setAttribute("aria-pressed",String(muted))
    choose.textContent=!row ? "Route Tab" : row.waiting && select.value===row.device ? "Retry" : "Switch Output"
    choose.disabled=!select.value || Boolean(row && !row.waiting && select.value===row.device)
  }
  function adjust() {
    paint()
    if(row) send("level",levels()).catch(failure)
  }
  select.onchange=()=>{
    if(!row) slider.value=Math.round((prefs.levels[select.value]??0.65)*100)
    paint()
  }
  slider.oninput=adjust
  slider.onchange=()=>{if(row) save(row.device,levels().level).catch(failure)}
  mute.onclick=()=>{muted=!muted;adjust()}
  choose.onclick=()=>change(row ? "switch" : "start",{
    ...levels(),device:select.value,label:select.selectedOptions[0].text
  })
  find(".stop").hidden=!row
  find(".stop").onclick=()=>change("stop",{id})
  paint()
  return el
}
function draw({rows,warning}) {
  dirty=rows.some(r=>r.waiting)
  $("notice").hidden=!warning
  $("current").replaceChildren(card(rows.find(r=>r.id===tab.id)))
  const others=rows.filter(r=>r.id!==tab.id)
  $("list").replaceChildren(...others.map(card))
  $("others").hidden=!others.length
  $("count").textContent=rows.length+" routed"
  $("all").disabled=!rows.length
  $("status").textContent=outputs.length ? "Use the Mac default for Chrome while routing tabs." :
    "Choose Find speakers and headphones to allow device discovery."
}
async function init() {
  ;[tab]=await chrome.tabs.query({active:true,currentWindow:true})
  prefs=await chrome.storage.local.get({last:"",levels:{}})
  await devices()
  draw(await send("list"))
  navigator.mediaDevices.addEventListener("devicechange",async()=>{
    try {
      await devices()
      const result=await send("devices",{devices:outputs.map(d=>d.deviceId)})
      if(!busy) draw(result)
    } catch(e){failure(e)}
  })
  api.onMessage.addListener((msg,sender)=>{
    if(sender.id!==api.id || msg.target!=="worker" || !msg.rows || busy) return
    if(msg.lost || msg.rows.some(r=>r.waiting) || dirty || msg.rows.length!==Number.parseInt($("count").textContent)) {
      dirty=msg.rows.some(r=>r.waiting)
      send("list").then(draw,failure)
    }
  })
}
$("devices").onclick=$("settings").onclick=()=>api.openOptionsPage()
$("dismiss").onclick=()=>change("dismiss")
$("all").onclick=()=>change("all")
init().catch(failure)

const api = chrome.runtime
let opening
const dispatch = cmd => api.sendMessage({target:"engine", cmd})
const mixer = async () => {
  const url = api.getURL("engine.html")
  if ((await api.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[url]})).length) return
  if (known.length) {
    for (const id of known) notices[id]=true
    await badge([])
  }
  opening ??= chrome.offscreen.createDocument({
    url:"engine.html", reasons:["USER_MEDIA"],
    justification:"Play audio from user-selected tabs through their selected speakers even when the menu closes."
  }).finally(() => { opening = undefined })
  await opening
}
// A cancellation may arrive while a popup is waiting for a tab capture token.
const selections=new Map()
const notices = {}
let badgeKey,storageKey,deviceError=false
let updates=Promise.resolve()
let saves=Promise.resolve()
function savePreference({device,level,clear}) {
  const write=saves.then(async()=>{
    const store=chrome.storage.local
    if (clear) { await store.remove(["last","levels"]); return {} }
    const current=await store.get({remember:true,levels:{}})
    if (!current.remember) return {}
    if (!device || !Number.isFinite(level)) throw Error("Invalid output preference.")
    const value={last:device,levels:{...current.levels,[device]:level}}
    await store.set(value)
    return value
  })
  saves=write.catch(()=>{})
  return write
}
let known = []
const loaded=chrome.storage.session.get(["lost","known"]).then(data=>{
  known=data.known || []
  Object.assign(notices,data.lost || {})
}).catch(()=>{
  // Session storage is a badge cache. The engine owns live routes.
  known=[]
})
function badge(snapshot) {
  known=snapshot.map(r=>r.id)
  if (!known.length) deviceError=false
  const state={lost:{...notices},known}
  const warn = deviceError || snapshot.some(r=>r.waiting) || Object.keys(notices).length > 0
  const text=warn ? "!" : snapshot.length ? String(snapshot.length) : ""
  const key=JSON.stringify(state)
  updates=updates.then(async()=>{
    if (key!==storageKey) {
      try {
        await chrome.storage.session.set(state)
        storageKey=key
      } catch { storageKey=undefined }
    }
    if (text!==badgeKey) {
      await chrome.action.setBadgeBackgroundColor({color:warn ? "#b34415" : "#2463bf"})
      await chrome.action.setBadgeText({text})
      badgeKey=text
    }
  }).catch(()=>{storageKey=badgeKey=undefined})
  return updates
}
async function handle(msg,sender) {
  if (sender.url===api.getURL("options.html") && msg.op==="clear") return savePreference({clear:true})
  if (sender.url === api.getURL("engine.html")) {
    if (msg.op==="preferences") return chrome.storage.local.get({reconnect:true})
    await loaded
    if (typeof msg.deviceError==="boolean") deviceError=msg.deviceError
    if (msg.lost) notices[msg.lost] = true
    if (msg.rows) await badge(msg.rows)
    return {}
  }
  if (sender.url !== api.getURL("panel.html")) throw Error("Open the SplitSound menu again.")
  const {op,id}=msg
  if (op==="save") return savePreference(msg)
  const selecting=op==="start" || op==="switch"
  const ticket={id,device:msg.device,level:msg.level,muted:msg.muted}
  if (selecting) selections.set(id,ticket)
  if (op==="level") {
    const intent=selections.get(id)
    if (intent) {
      if (Number.isFinite(msg.level)) intent.level=msg.level
      if (typeof msg.muted==="boolean") intent.muted=msg.muted
    }
  }
  if (op==="stop") selections.delete(id)
  if (op==="all") selections.clear()
  try {
    await loaded
    if (op!=="level") await mixer()
    return await operate(msg,()=>!selecting || selections.get(id)===ticket)
  } finally {
    if (selections.get(id)===ticket) {
      selections.delete(id)
      // A replacement popup may be waiting for this operation to end.
      api.sendMessage({target:"panel",settled:id}).catch(()=>{})
    }
  }
}
async function operate(msg,current) {
  const {op,id}=msg
  if (op === "start") {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
    if (!tab || tab.id !== id) throw Error("Open SplitSound on the playing tab.")
    if (!tab.url?.startsWith("https://") && !tab.url?.startsWith("http://"))
      throw Error("Use a regular website with a playing video.")
    const state = await dispatch({op:"list"})
    if (!state || state.error) throw Error("Mixer unavailable. Close the menu and retry.")
    if (!state.rows.some(r=>r.id===id)) {
      if (!current()) throw Error("Selection cancelled.")
      msg.token = await chrome.tabCapture.getMediaStreamId({targetTabId:id})
    }
    msg.title = tab.title?.slice(0,96) || "Tab " + id
  }
  if (op === "dismiss" || op === "all") for (const k in notices) delete notices[k]
  if (!current()) throw Error("Selection cancelled.")
  // During token acquisition the worker owns the intent. After dispatch,
  // the engine also receives level commands while the route is preparing.
  if (op==="start" || op==="switch") Object.assign(msg,selections.get(id))
  const result = await dispatch(msg)
  if (!result || result.error) throw Error(result?.error || "Mixer stopped. Check your Mac volume.")
  const pending=new Map(selections)
  for (const job of result.pending || []) pending.set(job.id,job)
  for (const row of result.rows) pending.delete(row.id)
  result.pending=[...pending.values()]
  if (op==="level") return result
  if (!current()) throw Error("Selection cancelled.")
  if (op === "start") delete notices[id]
  deviceError=!!result.deviceError && result.rows.length>0
  await badge(result.rows)
  return {...result, warning:Object.keys(notices).length>0}
}
api.onMessage.addListener((msg,sender,respond)=>{
  if (msg.target !== "worker" || sender.id !== api.id) return
  handle(msg,sender).then(respond,e=>respond({error:e.message}))
  return true
})
chrome.tabs.onRemoved.addListener(id=>{
  selections.delete(id)
  loaded.then(async()=>{
    delete notices[id]
    known=known.filter(key=>key!==id)
    storageKey=undefined
    const response=await dispatch({op:"stop",id}).catch(()=>null)
    if (response?.rows) await badge(response.rows)
    else await badge(known.map(id=>({id})))
  })
})
chrome.tabCapture.onStatusChanged.addListener(({tabId,status})=>{
  if (status==="error" || status==="stopped")
    dispatch({op:"check",id:tabId}).catch(async()=>{
      await loaded
      if (!known.includes(tabId)) return
      notices[tabId]=true
      await badge(known.filter(k=>k!==tabId).map(id=>({id})))
    })
})

chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==="local" && changes.reconnect)
    dispatch({op:"settings",reconnect:changes.reconnect.newValue!==false}).catch(()=>{})
})

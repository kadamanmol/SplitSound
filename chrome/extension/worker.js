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
const notices = {}
let known = []
const loaded=chrome.storage.session.get(["lost","known"]).then(data=>{
  known=data.known || []
  Object.assign(notices,data.lost || {})
})
async function badge(snapshot) {
  known=snapshot.map(r=>r.id)
  await chrome.storage.session.set({lost:notices,known})
  const warn = snapshot.some(r=>r.waiting) || Object.keys(notices).length > 0
  await chrome.action.setBadgeBackgroundColor({color:warn ? "#b34415" : "#2463bf"})
  await chrome.action.setBadgeText({text:warn ? "!" : snapshot.length ? String(snapshot.length) : ""})
}
async function handle(msg,sender) {
  await loaded
  if (sender.url === api.getURL("engine.html")) {
    if (msg.op==="preferences") return chrome.storage.local.get({reconnect:true})
    if (msg.lost) notices[msg.lost] = true
    if (msg.rows) await badge(msg.rows)
    return {}
  }
  if (sender.url !== api.getURL("panel.html")) throw Error("Open the SplitSound menu again.")
  await mixer()
  const {op,id} = msg
  if (op === "start") {
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
    if (!tab || tab.id !== id) throw Error("Open SplitSound on the playing tab.")
    if (!tab.url?.startsWith("https://") && !tab.url?.startsWith("http://"))
      throw Error("Use a regular website with a playing video.")
    const state = await dispatch({op:"list"})
    if (!state || state.error) throw Error("Mixer unavailable. Close the menu and retry.")
    if (!state.rows.some(r=>r.id===id)) {
      msg.token = await chrome.tabCapture.getMediaStreamId({targetTabId:id})
    }
    msg.title = tab.title?.slice(0,96) || "Tab " + id
  }
  if (op === "dismiss" || op === "all") for (const k in notices) delete notices[k]
  const result = await dispatch(msg)
  if (!result || result.error) throw Error(result?.error || "Mixer stopped. Check your Mac volume.")
  if (op === "start") delete notices[id]
  await badge(result.rows)
  return {...result, warning:Object.keys(notices).length>0}
}
api.onMessage.addListener((msg,sender,respond)=>{
  if (msg.target !== "worker" || sender.id !== api.id) return
  handle(msg,sender).then(respond,e=>respond({error:e.message}))
  return true
})
chrome.tabs.onRemoved.addListener(id=>{
  loaded.then(async()=>{
    delete notices[id]
    known=known.filter(key=>key!==id)
    await chrome.storage.session.set({lost:notices,known})
    dispatch({op:"stop",id}).catch(()=>{})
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

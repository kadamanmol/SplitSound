const $=id=>document.getElementById(id)
const media=navigator.mediaDevices, store=chrome.storage.local
const picker=typeof media.selectAudioOutput==="function"
$("explain").textContent=picker ?
  "Choose an output in Chrome. Repeat for each speaker or headset you want to make available." :
  "Chrome may hide outputs until you grant microphone access. Find devices briefly opens the default microphone and immediately stops all its tracks. No samples are processed or saved. Chrome may remember permission. Revoke it in Chrome settings at any time."
async function list(){
  const items=(await media.enumerateDevices()).filter(d=>d.kind==="audiooutput" && d.label)
  $("devices").replaceChildren(...items.map(d=>{
    const li=document.createElement("li"); li.textContent=d.label;return li
  }))
  $("message").textContent=items.length ? "Available outputs" : "No named devices available."
}
$("discover").onclick=async()=>{
  try {
    if(picker) await media.selectAudioOutput()
    else {
      const temporary=await media.getUserMedia({audio:true,video:false})
      temporary.getTracks().forEach(t=>t.stop())
    }
    await list()
  } catch(e) { $("message").textContent=e.message+" Check device permissions in Chrome and macOS." }
}
async function clear() {
  const reply=await chrome.runtime.sendMessage({target:"worker",op:"clear"})
  if (!reply || reply.error) { $("result").textContent="Could not clear suggestions. Please retry."; return }
  $("result").textContent="Suggestions cleared."
}
$("reset").onclick=clear
const current=await store.get({remember:true,reconnect:true})
for(const key of ["remember","reconnect"]) {
  $(key).checked=current[key]
  $(key).onchange=async()=>{
    await store.set({[key]:$(key).checked})
    if(key==="remember" && !$(key).checked) await clear()
  }
}
media.addEventListener("devicechange",list)
await list()

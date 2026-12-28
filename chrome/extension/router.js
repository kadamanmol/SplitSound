// Only a tab's latest pending operation may commit. Mute, stop and restore
// never wait for getUserMedia, setSinkId or a different tab's device.
export class Router {
  constructor(io) {
    this.io=io
    this.routes=new Map()
    this.pending=new Map()
    this.reconnect=true
  }
  rows() {
    return [...this.routes.values()].map(({id,title,device,label,level,muted,output})=>
      ({id,title,device,label,level,muted,waiting:!output}))
  }
  cancel(id) {
    const job=this.pending.get(id)
    if (!job) return
    this.pending.delete(id)
    job.abort?.()
    if (job.fresh) this.io.release(job.fresh)
  }
  stop(id) {
    this.cancel(id)
    const row=this.routes.get(id)
    if (!row) return
    this.routes.delete(id)
    row.output?.close(true)
    this.io.release(row.stream)
  }
  async select(cmd,automatic=false) {
    const {id,device,label}=cmd
    if (!device || device==="default" || device==="communications")
      throw Error("Choose a named output.")
    let row=this.routes.get(id)
    if (!row && (!cmd.token || cmd.op!=="start")) throw Error("Select this tab again.")
    this.cancel(id)
    const job={device,automatic}
    this.pending.set(id,job)
    const current=()=>this.pending.get(id)===job
    let candidate
    try {
      if (!row) {
        const stream=await this.io.capture(cmd.token,id)
        if (!current()) { this.io.release(stream); return }
        job.fresh=stream
        row={id,title:cmd.title || "Tab",stream,level:0.65,muted:false,version:0}
      }
      const version=row.version
      // Coalesce a burst of switches before allocating an AudioContext.
      await Promise.resolve()
      if (!current()) return
      candidate=await this.io.prepare(row.stream,device,job)
      if (!current()) return
      if (!this.io.live(row.stream) || !candidate.ready()) throw Error("Output unavailable.")
      // Preserve gain changes made while the new endpoint was being prepared.
      const next={...row}
      if (version===row.version) this.level(next,cmd)
      candidate.gain(next.muted ? 0 : next.level)
      const previous=row.output
      Object.assign(row,next,{output:candidate,device,label})
      this.routes.set(id,row)
      candidate=undefined
      job.fresh=undefined
      previous?.close()
    } catch (e) {
      if (current()) throw e
    } finally {
      candidate?.close(true)
      if (current()) {
        this.pending.delete(id)
        if (job.fresh) this.io.release(job.fresh)
      }
    }
  }
  async devices(ids) {
    const present=new Set(ids)
    const queue=[]
    for (const [id,job] of this.pending) {
      if (job.automatic && !present.has(job.device)) this.cancel(id)
    }
    for (const r of this.routes.values()) {
      if (!this.io.live(r.stream)) { this.stop(r.id); this.io.warn(r.id); continue }
      const exists=present.has(r.device)
      if (r.output && (!exists || !r.output.ready())) {
        r.output.close(true)
        r.output=undefined
      }
      if (!r.output && exists && this.reconnect && !this.pending.has(r.id)) queue.push(r)
    }
    // Re-check identity after every await. Another scan, stop or user choice wins.
    const scan=++this.scan
    const resume=async()=>{
      while (queue.length && this.reconnect && scan===this.scan) {
        const r=queue.shift()
        if (this.routes.get(r.id)!==r || r.output || this.pending.has(r.id)) continue
        try {
          await this.select({op:"switch",id:r.id,device:r.device,label:r.label},true)
        } catch { /* Retry only on a later device snapshot. */ }
      }
    }
    await Promise.all([resume(),resume()])
  }
  scan=0
  async run(cmd) {
    const {op,id}=cmd
    const row=this.routes.get(id)
    if (op==="start" || op==="switch") await this.select(cmd)
    else if (op==="level" && row) {
      const next={...row}
      this.level(next,cmd)
      row.output?.gain(next.muted ? 0 : next.level)
      Object.assign(row,next,{version:row.version+1})
    } else if (op==="stop") this.stop(cmd.id)
    else if (op==="all") {
      ++this.scan
      for (const key of new Set([...this.pending.keys(),...this.routes.keys()])) this.stop(key)
    } else if (op==="check" && row && !this.io.live(row.stream)) {
      this.stop(row.id)
      this.io.warn(row.id)
    } else if (op==="health") {
      for (const r of this.routes.values()) {
        if (r.output && !r.output.ready()) {
          r.output.close(true)
          r.output=undefined
        }
      }
    } else if (op==="devices") await this.devices(cmd.devices)
    else if (op==="settings") {
      this.reconnect=cmd.reconnect
      if (!this.reconnect) {
        ++this.scan
        for (const [key,job] of this.pending) if (job.automatic) this.cancel(key)
      }
    }
    return this.rows()
  }
  level(row,cmd) {
    if (Number.isFinite(cmd.level)) row.level=Math.max(0,Math.min(1,cmd.level))
    if (typeof cmd.muted==="boolean") row.muted=cmd.muted
  }
}

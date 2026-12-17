import { useState } from "react"
import { request } from "../../lib/api"
import { Button } from "../../components/ui/button"

type Row={title:string,question:string,status:string,revision:number,vote:number,report:boolean,resolved:boolean,reason:string,note:string}
export function PracticeRatings({cid}:{cid:number}){
 const [rows,set]=useState<Row[]>([])
 const [error,show]=useState("")
 async function load(row?:Row,action?:string){
  try{
   if(row)await request(`/creation/${cid}/moderate?qid=${encodeURIComponent(row.question)}&action=${action}`,{method:"POST"})
   set(await request<Row[]>(`/creation/${cid}/feedback`))
   show("")
  }catch(e){show(String(e))}
 }
 return <details className="rounded-lg border p-3" onToggle={e=>{if(e.currentTarget.open)void load()}}>
 <summary className="cursor-pointer">本班练习反馈 · {rows.length}</summary>
 <p className="text-sm text-muted-foreground">请在题库修正后复核。暂停课程题目会影响同课程各班，并结束相关在途轮次。</p>
 {error}
 {rows.map((r,i)=><div key={i} className="flex flex-wrap items-center gap-3 border-t py-2">
 <strong>{r.title} · v{r.revision}</strong>{r.report?'问题报告':''} {r.vote===1?'有帮助':r.vote===-1?'没帮助':''} {r.reason} {r.note}
 <Button variant="outline" onClick={()=>void load(r,r.status==='ready'?'pause':'resume')}>{r.status==='ready'?'暂停':'恢复'}</Button>
 {!r.resolved&&<Button onClick={()=>void load(r,'resolve')}>本题复核完成</Button>}</div>)}
 </details>
}

<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import { notify } from "../../shared/api"
import Icon from '../../shared/GameIcon.vue'
import {useLessonReader,makeQuote,scriptCues} from "./lessonReader"
import type {ReadingQuote} from "../../shared/assistantState"
import type { Mention } from "../assistant/conversation"
import { sourceExcerpt } from "../practice/questionText"
const props=defineProps<{practice?: boolean}>()
const emit=defineEmits<{excerpt:[item:Mention]}>()
const reader=useLessonReader()
type Source = ReadingQuote | Mention
const active=shallowRef<{quote:Source;above:boolean}|null>(null)
const button=ref<HTMLButtonElement>(),position=ref({})
const containers=props.practice
  ? ".question-prompt,.practice-question-heading h3,.coding-problem h3,.submission-explanation .answer-explanation"
  : ".script-body,.in-script,.lpb-subtitle:not(.is-error):not(.is-muted)"
const containerFor=(node:Node)=>(node instanceof Element ? node : node.parentElement)?.closest(containers)

function readSelection() {
  const selection=window.getSelection()
  if(!selection||selection.isCollapsed||selection.rangeCount!==1)return
  const range=selection.getRangeAt(0)
  const root=containerFor(range.startContainer)
  if(!root||containerFor(range.endContainer)!==root||!root.isConnected)return
  const text=range.toString()
  if(!text.trim())return
  if(props.practice) {
    const card=root.closest<HTMLElement>(".practice-question-card")
    const id=card?.dataset.questionId
    if(!id || !card?.closest("#practice-content-region,#arena-main-region"))return
    const submission_id=root.closest<HTMLElement>(".submission-explanation")?.dataset.submissionId
    if(root.closest(".submission-explanation") && !submission_id)return
    const detail=root.matches("h3") && range.startOffset===0 ? text.trim().replace(/^\d+\.\s+/,"") : text.trim()
    if(!detail)return
    const raw=root.getAttribute("data-excerpt-source")
    const original=raw ? sourceExcerpt(raw,detail) : detail
    if(!original)return
    const quote:Mention={type:"excerpt",question_id:id,submission_id,text:original,detail,label:submission_id?"解析摘录":"题目摘录"}
    return {root,range,quote}
  }
  if(!reader||!root.closest(".lesson-workspace"))return
  const prefix=range.cloneRange()
  prefix.selectNodeContents(root)
  prefix.setEnd(range.startContainer,range.startOffset)
  let start=prefix.toString().length+text.length-text.trimStart().length
  const source=root.matches(".script-body")?"transcript":root.matches(".in-script")?"outline":"subtitle"
  const page=source==="subtitle"?reader.current:Number(root.closest("[data-n],[data-p]")?.getAttribute(source==="outline"?"data-p":"data-n"))
  const script=reader.scripts[page]
  if(!script)return
  if(source==="subtitle"){
    const cue=scriptCues(script)[reader.line]
    if(!cue||cue.text!==root.textContent)return
    start+=cue.start
  }else if(source==="outline")start+=script.length-script.trimStart().length
  const quote=makeQuote(reader,source,page,start,start+text.trim().length)
  if(!quote||quote.text!==text.trim())return
  return {root,range,quote}
}
let dragging=false,frame=0

function hide(clear=false){
  const wasOpen=!!active.value
  active.value=null
  if(clear&&wasOpen)window.getSelection()?.removeAllRanges()
}
function update(){
  cancelAnimationFrame(frame)
  frame=requestAnimationFrame(()=>{
    const found=readSelection()
    if(!found||dragging||document.querySelector('dialog[open]'))return hide()
    const {root,range}=found
    const host=root.closest('.stream,.support-outline,.pdf-page-surface,.coding-pane-body,.question-paper,#practice-content-region,#arena-main-region')
    if(!host)return hide()
    const pane=host.getBoundingClientRect()
    const rects=Array.from(range.getClientRects()).filter(r=>
      r.width>0&&r.height>0&&r.top<pane.bottom&&r.bottom>pane.top)
    if(!rects.length)return hide()
    const first=rects[0]!,last=rects.at(-1)!
    const above=first.top>Math.max(pane.top,0)+55||last.bottom>pane.bottom-55
    const line=above?first:last
    const x=(line.left+line.right)/2
    const left=Math.max(56,pane.left+54,Math.min(x,pane.right-54,innerWidth-56))
    const top=above?Math.max(52,line.top-9):Math.min(innerHeight-52,line.bottom+9)
    position.value={left:left+'px',top:top+'px','--arrow-x':Math.max(-30,Math.min(30,x-left))+'px'}
    active.value={quote:found.quote,above}
  })
}
function changed(){
  if(reader?.playing&&readSelection())reader.pause()
  update()
}
function down(event:PointerEvent){
  if(!(event.target instanceof Element))return
  if(button.value?.contains(event.target))return
  hide()
  const source=event.target.closest(containers)
  dragging=Boolean(source)&&event.pointerType!=='touch'
  if(source?.matches('.lpb-subtitle')&&reader?.playing)reader.pause()
}
function up(){
  if(!dragging)return
  dragging=false
  changed()
}
function ask(){
  if(!active.value)return
  const quote=active.value.quote
  if(Array.from(quote.text || "").length>1200) {
    notify("引用最多 1200 字，请缩短选中的内容。")
    return
  }
  hide(true)
  if ("type" in quote) emit("excerpt",quote)
  else reader?.ask(quote)
}
function keys(event:KeyboardEvent){
  if(!active.value||event.isComposing)return
  if(event.key==='Escape'){event.preventDefault();hide(true)}
  else if(event.altKey&&event.code==='KeyQ'){event.preventDefault();ask()}
}
const controller=new AbortController()
onMounted(()=>{
  const {signal}=controller
  document.addEventListener('selectionchange',changed,{signal})
  document.addEventListener('pointerdown',down,{signal,capture:true})
  window.addEventListener('pointerup',up,{signal,capture:true})
  window.addEventListener('pointercancel',up,{signal,capture:true})
  window.addEventListener('keydown',keys,{signal,capture:true})
  window.addEventListener('scroll',()=>{if(active.value)update()},{signal,capture:true,passive:true})
  window.addEventListener('resize',update,{signal})
})
watch(()=>reader?.continuous,()=>hide(true))
onBeforeUnmount(()=>{controller.abort();cancelAnimationFrame(frame)})
</script>
<template>
  <button v-if="active" ref="button" type="button" class="selection-ask"
    :class="{above:active.above}" :style="position" aria-keyshortcuts="Alt+Q"
    title="引用选中文字，向助教提问（Alt+Q）"
    @pointerdown.prevent @mousedown.prevent @click.stop="ask">
    <Icon name="sparkles"/>问 AI
  </button>
</template>
<style>
.game-workspace button.selection-ask {
  position:fixed;z-index:500;display:inline-flex;align-items:center;justify-content:center;gap:7px;
  color:#fff9e9;background:#21493c;border:1px solid #163b30;border-radius:8px;
  box-shadow:0 3px 12px #182b2238,0 1px 3px #182b2226;
  font-size:14px;line-height:1.4;min-width:88px;min-height:35px;padding:6px 13px;
  transform:translateX(-50%);user-select:none;white-space:nowrap;
}
.game-workspace button.selection-ask.above {transform:translate(-50%,-100%)}
.game-workspace button.selection-ask::before {
  content:"";position:absolute;width:10px;height:10px;background:inherit;
  top:-5px;left:calc(50% + var(--arrow-x) - 5px);transform:rotate(45deg);border-radius:1px;
}
.game-workspace button.selection-ask.above::before {top:auto;bottom:-5px}
.game-workspace button.selection-ask:hover {background:#32604e}
.selection-ask .game-icon {color:#f2ca7e;width:16px;height:16px}
@media(pointer:coarse) {
  .game-workspace button.selection-ask {min-height:44px}
}
</style>

import {mock, test, expect} from "bun:test"
mock.module("@opencode/plugin/tui",()=>({Plugin:{define:fn=>fn}}))
mock.module("solid-js",()=>({
 createSignal:(initial)=>{let value=initial;return [()=>value,next=>{value=typeof next==="function"?next(value):next}]},
 createMemo:fn=>fn,
 Index:()=>null,Show:()=>null,For:()=>null,
}))
mock.module("react/jsx-dev-runtime",()=>({jsxDEV:()=>null,Fragment:()=>null}))
const {default:terminal}=await import("../tui.tsx")
const tick=()=>new Promise(r=>setTimeout(r,0))
const dialog={boot:"test",version:1,provider:"copilot",rows:[
 {id:"1",name:"Example",secondaryLabel:"Extra",editable:true,active:false},
 {id:"2",name:"Other",active:true},
]}
function serve(){
 const calls=[],toasts=[]
 const settings={open:true,showNames:false}
 let commands,select
 const methods={
  view:async()=>{calls.push("view");return {boot:"test",seq:1}},
  accounts:async()=>{calls.push("accounts");return dialog},
  events:{on:()=>()=>{}},
 }
 const stop=terminal.setup({
   storage:{store:()=>[settings, async fn=>fn(settings)]},client:{rpc:()=>methods},
   ui:{slot:()=>()=>{},toast:{show:v=>toasts.push(v)},dialog:{select:async v=>{select=v},set(){}}},
   keymap:{layer:f=>commands=()=>f().commands},
 })
 const cmd=id=>commands().find(x=>x.slash.name===id)
 return {cmd, settings,calls,toasts,stop, dialog:()=>select}
}
test("terminal uses environment precedence, auto-cycle, explicit language and localized account actions",async()=>{
 process.env.LC_ALL="C.UTF-8"
 process.env.LC_MESSAGES="zh_CN.UTF-8"
 process.env.LANG="en.UTF-8"
 const t=serve()
 try {
  expect(t.cmd("quota").title).toBe("刷新额度")
  const language=t.cmd("quota-language")
  expect(language.slash.arguments).toBe(true)
  language.run()
  await tick()
  expect(t.settings.language).toBe("en")
  expect(t.cmd("quota").title).toBe("Refresh quota")
  language.run("invalid")
  expect(t.settings.language).toBe("en")
  language.run("zh")
  language.run()
  await tick()
  expect(t.settings.language).toBe("auto")
  expect(t.cmd("quota").title).toBe("刷新额度")
  language.run(" EN ")
  await tick()
  expect(t.calls).toEqual(["view"])
  t.cmd("quota-copilot").run()
  await tick()
  expect(t.dialog().title).toBe("Copilot accounts")
  expect(t.dialog().actions.map(a=>a.title)).toEqual(["Refresh","Pause or resume","Rename"])
  expect(t.dialog().options.map(o=>o.title)).toEqual(["Other","Example"])
  expect(t.dialog().options[1].description).toBe("Extra")
  expect(t.calls).toEqual(["view","accounts"])
 } finally {t.stop()}
})
test("LC_ALL overrides lower-priority language settings",()=>{
 process.env.LC_ALL="en_US.utf8"
 process.env.LC_MESSAGES="zh_CN.UTF-8"
 process.env.LANG="zh"
 const t=serve()
 try {expect(t.cmd("quota").title).toBe("Refresh quota")} finally {t.stop()}
})

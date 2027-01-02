// dsh-gecho client half (browser). Hand-written, no build step.
//
// Registers a "Gecho" entry in the sidebar and a main-area panel that hosts the
// unchanged MCP App workbench page in a sandboxed iframe. The panel plays the
// MCP Apps *host* role for that page: it answers `ui/initialize`, forwards
// `tools/call` to the host half (`POST gecho/tools/call`), opens links, and turns
// `ui/message` into a conversation draft.
// All logic stays in the tools; this file is only a thin shell.
window.__ModuleLoader__.load({id:"dsh-gecho",factory:(require)=>{
const module={exports:{}};
const React=require("react");
const h=React.createElement;
const PANEL_ID="gecho";

function GechoIcon({size}){
  const s=size||18;
  return h("svg",{width:s,height:s,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:2,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":true},
    h("circle",{cx:11,cy:11,r:7}),h("path",{d:"M20 20l-3.5-3.5"}));
}

async function callHost(params){
  const res=await fetch("gecho/tools/call",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:params?.name,arguments:params?.arguments})});
  const body=await res.json().catch(()=>({}));
  if(!res.ok) throw new Error(body.error||("HTTP "+res.status));
  return body;
}

// Puts the page's message into a conversation draft; the user reviews and sends it.
// `uiWorkspace` is optional: without it the page tells the user what to say instead.
function draftMessage(ctx,params){
  const text=(Array.isArray(params?.content)?params.content:[]).filter(b=>b?.type==="text").map(b=>b.text).join("\n").trim();
  const workspace=ctx.get("uiWorkspace");
  if(!text||typeof workspace?.startSession!=="function") throw new Error("Cannot open a conversation draft");
  workspace.startSession(undefined,{prompt:text,whenDraftExists:"append"});
}

function GechoPanel({ctx}){
  const frameRef=React.useRef(null);
  const [html,setHtml]=React.useState(null);
  const [error,setError]=React.useState(null);

  React.useEffect(()=>{
    let alive=true;
    fetch("gecho/view").then(r=>r.ok?r.text():Promise.reject(new Error("HTTP "+r.status)))
      .then(t=>{if(alive) setHtml(t)}).catch(e=>{if(alive) setError(String(e.message||e))});
    return ()=>{alive=false};
  },[]);

  React.useEffect(()=>{
    const onMessage=async(event)=>{
      const frame=frameRef.current&&frameRef.current.contentWindow;
      const msg=event.data;
      if(!frame||event.source!==frame||!msg||msg.jsonrpc!=="2.0"||!msg.method) return;
      const reply=(payload)=>frame.postMessage({jsonrpc:"2.0",...payload},"*");
      if(msg.id==null) return; // notifications (initialized, size-changed) need no answer
      if(msg.method==="ui/initialize"){
        reply({id:msg.id,result:{protocolVersion:"2026-01-26",hostInfo:{name:"dsh-gecho",version:"0.5.0"},hostContext:{displayMode:"fullscreen"}}});
      }else if(msg.method==="tools/call"){
        try{ reply({id:msg.id,result:await callHost(msg.params)}); }
        catch(e){ reply({id:msg.id,error:{code:-32000,message:String(e.message||e)}}); }
      }else if(msg.method==="ui/message"){
        try{ draftMessage(ctx,msg.params); reply({id:msg.id,result:{}}); }
        catch(e){ reply({id:msg.id,error:{code:-32000,message:String(e.message||e)}}); }
      }else if(msg.method==="ui/request-display-mode"){
        reply({id:msg.id,result:{mode:"fullscreen"}}); // the panel is always the large view
      }else if(msg.method==="ui/open-link"){
        const url=String(msg.params&&msg.params.url||"");
        if(/^https?:\/\//i.test(url)) window.open(url,"_blank","noopener,noreferrer");
        reply({id:msg.id,result:{}});
      }else{
        reply({id:msg.id,error:{code:-32601,message:"Method not supported: "+msg.method}});
      }
    };
    window.addEventListener("message",onMessage);
    return ()=>window.removeEventListener("message",onMessage);
  },[]);

  const box={display:"flex",flexDirection:"column",height:"100%",minHeight:480,width:"100%"};
  if(error) return h("div",{style:{...box,padding:24}},"Gecho 面板加载失败："+error);
  if(html===null) return h("div",{style:{...box,padding:24}},"正在加载 Gecho…");
  return h("div",{style:box},
    h("iframe",{ref:frameRef,title:"Gecho",sandbox:"allow-scripts",srcDoc:html,style:{flex:1,width:"100%",border:0}}));
}

function apply(ctx){
  const Panel=()=>h(GechoPanel,{ctx});
  ctx.slots.inject("main",()=>ctx.slots.register({name:"main",key:PANEL_ID},Panel));
  ctx.effect(()=>{
    let dispose=ctx.slots.inject("sidebar.panellist",()=>ctx.slots.register(
      {name:"sidebar.panellist",id:PANEL_ID,order:6,label:()=>"Gecho"},GechoIcon));
    return ()=>{dispose&&dispose()};
  },"dsh-gecho: sidebar entry");
}

module.exports={inject:["slots"],apply};
return module.exports}})

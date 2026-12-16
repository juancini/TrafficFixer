var E=Object.defineProperty;var D=(f,e,s)=>e in f?E(f,e,{enumerable:!0,configurable:!0,writable:!0,value:s}):f[e]=s;var g=(f,e,s)=>D(f,typeof e!="symbol"?e+"":e,s);(function(){const e=document.createElement("link").relList;if(e&&e.supports&&e.supports("modulepreload"))return;for(const o of document.querySelectorAll('link[rel="modulepreload"]'))n(o);new MutationObserver(o=>{for(const i of o)if(i.type==="childList")for(const t of i.addedNodes)t.tagName==="LINK"&&t.rel==="modulepreload"&&n(t)}).observe(document,{childList:!0,subtree:!0});function s(o){const i={};return o.integrity&&(i.integrity=o.integrity),o.referrerPolicy&&(i.referrerPolicy=o.referrerPolicy),o.crossOrigin==="use-credentials"?i.credentials="include":o.crossOrigin==="anonymous"?i.credentials="omit":i.credentials="same-origin",i}function n(o){if(o.ep)return;o.ep=!0;const i=s(o);fetch(o.href,i)}})();class A{constructor(){g(this,"centerX",0);g(this,"centerY",0);g(this,"zoom",2);g(this,"width",1280);g(this,"height",720)}resize(e,s){this.width=Math.max(1,e),this.height=Math.max(1,s)}worldToScreen(e,s){return{x:this.width*.5+(e-this.centerX)*this.zoom,y:this.height*.5-(s-this.centerY)*this.zoom}}screenToWorld(e,s){return{x:this.centerX+(e-this.width*.5)/this.zoom,y:this.centerY-(s-this.height*.5)/this.zoom}}panByScreenDelta(e,s){this.centerX-=e/this.zoom,this.centerY+=s/this.zoom}zoomAtScreenPoint(e,s,n){const o=this.screenToWorld(s,n),i=Math.min(28,Math.max(.55,this.zoom*e));this.zoom=i;const t=this.screenToWorld(s,n);this.centerX+=o.x-t.x,this.centerY+=o.y-t.y}focusOn(e,s,n){this.centerX=e,this.centerY=s,n!==void 0&&(this.zoom=n)}}function k(f,e,s,n,o){const i=1-o,t=i*i,r=o*o,d=t*i,l=r*o;return{x:d*f.x+3*t*o*e.x+3*i*r*s.x+l*n.x,y:d*f.y+3*t*o*e.y+3*i*r*s.y+l*n.y}}const L=7;function R(f){return f>=.78?"#22c55e":f>=.5?"#eab308":f>=.25?"#f97316":"#ef4444"}class q{constructor(e){g(this,"ctx");const s=e.getContext("2d");if(!s)throw new Error("Could not acquire 2D canvas context");this.ctx=s}render(e,s,n,o,i,t){const r=this.ctx,d=window.devicePixelRatio||1,l=e.width,c=e.height;if(r.save(),r.setTransform(d,0,0,d,0,0),r.fillStyle="#0d131d",r.fillRect(0,0,l,c),this.drawGrid(e,l,c),!s){r.restore();return}const u=s.network,h=e.zoom>=2.2,a=e.zoom>=4.2,p=[...u.segments].sort((m,b)=>m.layer-b.layer);for(const m of p)this.drawRoadCasing(e,m,i,t,h);for(const m of u.nodes)this.drawJunctionApron(e,m,u,t,h);h&&this.drawLaneDetails(e,s,u),this.drawStreetLabels(e,u,h),h&&this.drawSignalAspects(e,u,o),n&&this.drawVehicles(e,n,h),(t.showHeatmap||!h)&&this.drawBottleneckHalos(e,u,i),this.drawEditorOverlays(e,s,t,h,a),r.restore()}drawGrid(e,s,n){const o=this.ctx,i=e.zoom>4?20:e.zoom>1.5?50:100,t=e.screenToWorld(0,0),r=e.screenToWorld(s,n),d=Math.floor(t.x/i)*i,l=Math.ceil(r.x/i)*i,c=Math.floor(r.y/i)*i,u=Math.ceil(t.y/i)*i;o.strokeStyle="rgba(148, 163, 184, 0.06)",o.lineWidth=1,o.beginPath();for(let h=d;h<=l;h+=i){const a=e.worldToScreen(h,0);o.moveTo(a.x,0),o.lineTo(a.x,n)}for(let h=c;h<=u;h+=i){const a=e.worldToScreen(0,h);o.moveTo(0,a.y),o.lineTo(s,a.y)}o.stroke()}drawRoadCasing(e,s,n,o,i){const t=this.ctx,r=s.forwardLanes.length+s.backwardLanes.length,d=Math.max(3,r*s.laneWidth*e.zoom),l=e.worldToScreen(s.p0.x,s.p0.y),c=e.worldToScreen(s.p1.x,s.p1.y),u=e.worldToScreen(s.p2.x,s.p2.y),h=e.worldToScreen(s.p3.x,s.p3.y),a=o.selectedSegmentId===s.id,p=o.hoveredSegmentId===s.id,m=o.tool==="bulldoze"&&p;if(t.save(),t.lineCap="round",t.lineJoin="round",s.layer<0&&(t.globalAlpha=.45,t.setLineDash([8,6])),(a||p)&&(t.beginPath(),t.moveTo(l.x,l.y),t.bezierCurveTo(c.x,c.y,u.x,u.y,h.x,h.y),t.strokeStyle=m?"rgba(239, 68, 68, 0.85)":a?"#38bdf8":"rgba(56, 189, 248, 0.55)",t.lineWidth=d+6,t.stroke()),t.beginPath(),t.moveTo(l.x,l.y),t.bezierCurveTo(c.x,c.y,u.x,u.y,h.x,h.y),o.showHeatmap||!i){const b=(n==null?void 0:n.segmentCongestion[s.id])??1;t.strokeStyle=m?"#ef4444":R(b),t.lineWidth=i?d:Math.max(2.5,d*.85),t.stroke()}else t.strokeStyle=m?"#7f1d1d":s.layer<0?"#1e293b":s.highwayClass==="primary"||s.highwayClass==="roundabout"?"#273244":"#1f2937",t.lineWidth=d,t.stroke(),t.strokeStyle="rgba(148, 163, 184, 0.25)",t.lineWidth=d+1.2,t.globalCompositeOperation="destination-over",t.stroke(),t.globalCompositeOperation="source-over";i&&s.forwardLanes.length>0&&s.backwardLanes.length>0&&(t.setLineDash([]),t.beginPath(),t.moveTo(l.x,l.y),t.bezierCurveTo(c.x,c.y,u.x,u.y,h.x,h.y),t.strokeStyle="rgba(250, 204, 21, 0.65)",t.lineWidth=Math.max(1,.22*e.zoom),t.stroke()),t.restore()}drawJunctionApron(e,s,n,o,i){const t=n.segments.filter(p=>p.startNodeId===s.id||p.endNodeId===s.id);if(t.length===0)return;const r=Math.max(...t.map(p=>p.forwardLanes.length+p.backwardLanes.length)),d=Math.max(3.5,r*1.65*e.zoom),l=e.worldToScreen(s.x,s.y),c=o.selectedNodeId===s.id,u=o.hoveredNodeId===s.id,h=o.tool==="bulldoze"&&u,a=this.ctx;a.save(),(t.length>=3||c||u||o.tool!=="inspect")&&(a.beginPath(),a.arc(l.x,l.y,i?d:Math.max(3,d*.7),0,Math.PI*2),a.fillStyle=h?"rgba(239, 68, 68, 0.85)":s.layer<0?"rgba(30, 41, 59, 0.6)":"#243041",a.fill(),(c||u)&&(a.lineWidth=2.5,a.strokeStyle=h?"#fca5a5":"#38bdf8",a.stroke())),(i||o.tool==="signal_editor"||o.tool==="lane_connector")&&(s.control==="signal"?(a.beginPath(),a.arc(l.x,l.y,Math.max(3.5,Math.min(7,e.zoom*1.1)),0,Math.PI*2),a.fillStyle="#0f172a",a.fill(),a.lineWidth=1.5,a.strokeStyle="#f59e0b",a.stroke()):s.control==="roundabout"&&t.length>=3&&(a.beginPath(),a.arc(l.x,l.y,Math.max(2.8,Math.min(5.5,e.zoom*.8)),0,Math.PI*2),a.fillStyle="#38bdf8",a.fill())),a.restore()}drawLaneDetails(e,s,n){const o=this.ctx,i=new Map;for(const t of n.segments)i.set(t.id,t);o.save();for(const t of s.lanes)if(!(t.points.length<4)){if(t.role==="bus"){o.beginPath();for(let r=0;r<t.points.length;r+=2){const d=e.worldToScreen(t.points[r],t.points[r+1]);r===0?o.moveTo(d.x,d.y):o.lineTo(d.x,d.y)}o.strokeStyle="rgba(244, 63, 94, 0.28)",o.lineWidth=Math.max(2,2.7*e.zoom),o.stroke()}if(e.zoom>=4.2){o.beginPath();for(let r=0;r<t.points.length;r+=2){const d=e.worldToScreen(t.points[r],t.points[r+1]);r===0?o.moveTo(d.x,d.y):o.lineTo(d.x,d.y)}o.setLineDash([4,6]),o.strokeStyle="rgba(203, 213, 225, 0.14)",o.lineWidth=1,o.stroke(),o.setLineDash([])}}o.restore()}drawStreetLabels(e,s,n){const o=this.ctx;o.save(),o.font=n?"600 11px Inter, system-ui, sans-serif":"600 10px Inter, system-ui, sans-serif",o.textAlign="center",o.textBaseline="middle";const i=new Set;for(const t of s.segments){if(!t.name||t.name==="Calle s/n"||Math.hypot(t.p3.x-t.p0.x,t.p3.y-t.p0.y)<(n?25:55)||!n&&t.highwayClass==="residential"||!n&&i.has(t.name))continue;i.add(t.name);const d=k(t.p0,t.p1,t.p2,t.p3,.5),l=e.worldToScreen(d.x,d.y);if(l.x<-80||l.x>e.width+80||l.y<-40||l.y>e.height+40)continue;o.fillStyle="rgba(15, 23, 42, 0.72)";const c=o.measureText(t.name).width;o.fillRect(l.x-c*.5-4,l.y-8,c+8,16),o.fillStyle=t.isRoundabout?"#7dd3fc":"rgba(226, 232, 240, 0.85)",o.fillText(t.name,l.x,l.y)}o.restore()}drawSignalAspects(e,s,n){const o=this.ctx,i=new Map;for(const r of s.nodes)i.set(r.id,r);const t=new Map;for(const r of s.segments)t.set(r.id,r);o.save();for(const r of n){const d=i.get(r.nodeId);if(d)for(const l of r.approaches){const c=t.get(l.segmentId);if(!c)continue;const u=c.endNodeId===d.id,h=k(c.p0,c.p1,c.p2,c.p3,u?.86:.14),a=e.worldToScreen(h.x,h.y),p=Math.max(3,Math.min(5.5,e.zoom*.75));o.beginPath(),o.arc(a.x,a.y,p,0,Math.PI*2),o.fillStyle=l.aspect==="green"?"#22c55e":l.aspect==="yellow"?"#facc15":"#ef4444",o.fill(),o.lineWidth=1,o.strokeStyle="#090d16",o.stroke()}}o.restore()}drawVehicles(e,s,n){const o=this.ctx,i=Math.floor(s.length/L);o.save();for(let t=0;t<i;t++){const r=t*L,d=s[r+1],l=s[r+2],c=s[r+3],u=s[r+4],h=s[r+5],a=s[r+6],p=e.worldToScreen(d,l);if(p.x<-30||p.x>e.width+30||p.y<-30||p.y>e.height+30)continue;const m=h>.5;if(!n){o.beginPath(),o.arc(p.x,p.y,m?3.2:2.1,0,Math.PI*2),o.fillStyle=m?"#38bdf8":a>12?"#ef4444":u<2?"#f59e0b":"#f8fafc",o.fill();continue}const b=Math.max(5,(m?10.2:4.4)*e.zoom),y=Math.max(2.8,(m?2.5:2)*e.zoom);o.save(),o.translate(p.x,p.y),o.rotate(-c),o.fillStyle=m?"#0ea5e9":a>15?"#fb7185":u<1.5?"#fbbf24":"#e2e8f0",o.beginPath(),o.roundRect(-b*.5,-y*.5,b,y,Math.min(3,y*.3)),o.fill(),u<1.5&&e.zoom>=3.5&&(o.fillStyle="#ef4444",o.fillRect(-b*.5,-y*.42,Math.max(1.5,b*.12),y*.84)),e.zoom>=4&&(o.fillStyle="#0f172a",o.fillRect(b*.14,-y*.36,b*.18,y*.72)),o.restore()}o.restore()}drawBottleneckHalos(e,s,n){if(!n)return;const o=this.ctx,i=new Map;for(const t of s.segments){const r=n.segmentQueues[t.id]??0;r>2&&(i.set(t.endNodeId,(i.get(t.endNodeId)??0)+r),i.set(t.startNodeId,(i.get(t.startNodeId)??0)+r*.3))}o.save();for(const t of s.nodes){const r=i.get(t.id)??0;if(r<3)continue;const d=e.worldToScreen(t.x,t.y),l=Math.min(55,(10+r*2.2)*Math.sqrt(e.zoom*.5)),c=o.createRadialGradient(d.x,d.y,2,d.x,d.y,l);c.addColorStop(0,"rgba(239, 68, 68, 0.42)"),c.addColorStop(1,"rgba(239, 68, 68, 0)"),o.fillStyle=c,o.beginPath(),o.arc(d.x,d.y,l,0,Math.PI*2),o.fill()}o.restore()}drawEditorOverlays(e,s,n,o,i){const t=this.ctx,r=s.network;if((n.tool==="curve_node"||n.tool==="inspect")&&n.selectedSegmentId!==null){const d=r.segments.find(l=>l.id===n.selectedSegmentId);if(d){const l=e.worldToScreen(d.p0.x,d.p0.y),c=e.worldToScreen(d.p1.x,d.p1.y),u=e.worldToScreen(d.p2.x,d.p2.y),h=e.worldToScreen(d.p3.x,d.p3.y);t.save(),t.strokeStyle="rgba(56, 189, 248, 0.7)",t.lineWidth=1.5,t.setLineDash([4,4]),t.beginPath(),t.moveTo(l.x,l.y),t.lineTo(c.x,c.y),t.moveTo(h.x,h.y),t.lineTo(u.x,u.y),t.stroke(),t.setLineDash([]);for(const a of[c,u])t.beginPath(),t.arc(a.x,a.y,6,0,Math.PI*2),t.fillStyle="#0ea5e9",t.fill(),t.lineWidth=2,t.strokeStyle="#ffffff",t.stroke();t.restore()}}if(n.drawPreview){const d=n.drawPreview,l=e.worldToScreen(d.startPos.x,d.startPos.y),c=e.worldToScreen(d.endPos.x,d.endPos.y);if(t.save(),t.strokeStyle=d.snappedEndNodeId?"#22c55e":"#38bdf8",t.lineWidth=Math.max(4,6.4*e.zoom),t.globalAlpha=.5,t.lineCap="round",t.beginPath(),d.viaPos){const u=e.worldToScreen(d.viaPos.x,d.viaPos.y);t.moveTo(l.x,l.y),t.quadraticCurveTo(2*u.x-.5*(l.x+c.x),2*u.y-.5*(l.y+c.y),c.x,c.y)}else t.moveTo(l.x,l.y),t.lineTo(c.x,c.y);t.stroke(),t.restore()}if(n.tool==="split_road"&&n.splitPreviewPoint){const d=e.worldToScreen(n.splitPreviewPoint.x,n.splitPreviewPoint.y);t.save(),t.beginPath(),t.arc(d.x,d.y,7,0,Math.PI*2),t.fillStyle="#facc15",t.fill(),t.lineWidth=2,t.strokeStyle="#0f172a",t.stroke(),t.restore()}if(n.tool==="lane_connector"&&n.selectedNodeId!==null){const d=n.selectedNodeId,l=s.turns.filter(a=>a.nodeId===d);t.save();for(const a of l)if(!(n.selectedConnectorLaneId!==null&&a.fromLaneId!==n.selectedConnectorLaneId)&&!(a.points.length<4)){t.beginPath();for(let p=0;p<a.points.length;p+=2){const m=e.worldToScreen(a.points[p],a.points[p+1]);p===0?t.moveTo(m.x,m.y):t.lineTo(m.x,m.y)}t.strokeStyle=a.enabled?a.turnKind==="left"?"#38bdf8":a.turnKind==="right"?"#a855f7":"#22c55e":"rgba(148, 163, 184, 0.25)",t.lineWidth=a.enabled?3:1.5,a.enabled?t.setLineDash([]):t.setLineDash([4,4]),t.stroke()}t.setLineDash([]);const c=s.lanes.filter(a=>a.toNodeId===d),u=s.lanes.filter(a=>a.fromNodeId===d),h=(a,p)=>{const m=p?a.points.length-2:0,b=e.worldToScreen(a.points[m],a.points[m+1]),y=n.selectedConnectorLaneId===a.id,T=n.hoveredConnectorTargetLaneId===a.id;t.beginPath(),t.arc(b.x,b.y,y||T?7.5:5.5,0,Math.PI*2),t.fillStyle=p?y?"#facc15":"#f97316":T?"#22c55e":"#38bdf8",t.fill(),t.lineWidth=1.8,t.strokeStyle="#090d16",t.stroke()};for(const a of c)h(a,!0);if(n.selectedConnectorLaneId!==null)for(const a of u)h(a,!1);t.restore()}}}class H{constructor(e,s,n,o){g(this,"tool","inspect");g(this,"selectedNodeId",null);g(this,"selectedSegmentId",null);g(this,"hoveredNodeId",null);g(this,"hoveredSegmentId",null);g(this,"selectedConnectorLaneId",null);g(this,"hoveredConnectorTargetLaneId",null);g(this,"showHeatmap",!1);g(this,"drawSettings",{forwardCount:2,backwardCount:2,busLane:!1,speedKmh:50,curved:!1});g(this,"graphData",null);g(this,"isPanning",!1);g(this,"panMoved",!1);g(this,"lastMouse",{x:0,y:0});g(this,"draggingNodeId",null);g(this,"draggingHandle",null);g(this,"drawStart",null);g(this,"drawVia",null);g(this,"mouseWorld",{x:0,y:0});g(this,"splitPreviewPoint",null);this.canvas=e,this.camera=s,this.postToWorker=n,this.onSelectionChange=o,this.attachEvents()}setGraphData(e){this.graphData=e,this.selectedNodeId!==null&&!e.network.nodes.some(s=>s.id===this.selectedNodeId)&&(this.selectedNodeId=null,this.selectedConnectorLaneId=null),this.selectedSegmentId!==null&&!e.network.segments.some(s=>s.id===this.selectedSegmentId)&&(this.selectedSegmentId=null),this.onSelectionChange()}setTool(e){this.tool=e,this.drawStart=null,this.drawVia=null,this.splitPreviewPoint=null,this.selectedConnectorLaneId=null,this.hoveredConnectorTargetLaneId=null,this.onSelectionChange()}getOverlayState(){let e=null;if(this.tool==="draw_road"&&this.drawStart){const s=this.findNearestNode(this.mouseWorld.x,this.mouseWorld.y,14/this.camera.zoom+8);e={startPos:this.drawStart.pos,viaPos:this.drawVia,endPos:s?{x:s.x,y:s.y}:this.mouseWorld,snappedEndNodeId:(s==null?void 0:s.id)??null}}return{tool:this.tool,selectedNodeId:this.selectedNodeId,selectedSegmentId:this.selectedSegmentId,hoveredNodeId:this.hoveredNodeId,hoveredSegmentId:this.hoveredSegmentId,selectedConnectorLaneId:this.selectedConnectorLaneId,hoveredConnectorTargetLaneId:this.hoveredConnectorTargetLaneId,showHeatmap:this.showHeatmap,drawPreview:e,splitPreviewPoint:this.splitPreviewPoint}}attachEvents(){this.canvas.addEventListener("contextmenu",e=>e.preventDefault()),this.canvas.addEventListener("mousedown",e=>{const s=this.canvas.getBoundingClientRect(),n=e.clientX-s.left,o=e.clientY-s.top;if(this.lastMouse={x:n,y:o},this.mouseWorld=this.camera.screenToWorld(n,o),e.button===1||e.button===2){this.isPanning=!0,this.panMoved=!1;return}if(!(e.button!==0||!this.graphData)){if((this.tool==="curve_node"||this.tool==="inspect")&&this.selectedSegmentId!==null){const i=this.graphData.network.segments.find(t=>t.id===this.selectedSegmentId);if(i){const t=this.camera.worldToScreen(i.p1.x,i.p1.y),r=this.camera.worldToScreen(i.p2.x,i.p2.y);if(Math.hypot(n-t.x,o-t.y)<12){this.draggingHandle={segmentId:i.id,which:"p1"};return}if(Math.hypot(n-r.x,o-r.y)<12){this.draggingHandle={segmentId:i.id,which:"p2"};return}}}if(this.tool==="curve_node"){const i=this.findNearestNode(this.mouseWorld.x,this.mouseWorld.y,Math.max(8,14/this.camera.zoom));if(i){this.draggingNodeId=i.id,this.selectedNodeId=i.id,this.selectedSegmentId=null,this.onSelectionChange();return}const t=this.findNearestSegment(this.mouseWorld.x,this.mouseWorld.y);if(t){this.selectedSegmentId=t.segment.id,this.selectedNodeId=null,this.onSelectionChange();return}}if(this.tool==="inspect"||this.tool==="signal_editor"){const i=this.findNearestNode(this.mouseWorld.x,this.mouseWorld.y,Math.max(7,13/this.camera.zoom));if(i){this.selectedNodeId=i.id,this.selectedSegmentId=null,this.onSelectionChange();return}const t=this.findNearestSegment(this.mouseWorld.x,this.mouseWorld.y);if(t&&this.tool==="inspect"){this.selectedSegmentId=t.segment.id,this.selectedNodeId=null,this.onSelectionChange();return}this.isPanning=!0,this.panMoved=!1;return}if(this.tool==="draw_road"){this.handleDrawRoadClick();return}if(this.tool==="split_road"){const i=this.findNearestSegment(this.mouseWorld.x,this.mouseWorld.y);i&&this.postToWorker({type:"edit_split_segment",segmentId:i.segment.id,tNorm:i.tNorm});return}if(this.tool==="lane_connector"){this.handleLaneConnectorClick(n,o);return}if(this.tool==="bulldoze"){const i=this.findNearestNode(this.mouseWorld.x,this.mouseWorld.y,Math.max(7,13/this.camera.zoom));if(i){this.postToWorker({type:"edit_bulldoze_node",nodeId:i.id});return}const t=this.findNearestSegment(this.mouseWorld.x,this.mouseWorld.y);t&&this.postToWorker({type:"edit_bulldoze_segment",segmentId:t.segment.id})}}}),window.addEventListener("mousemove",e=>{const s=this.canvas.getBoundingClientRect(),n=e.clientX-s.left,o=e.clientY-s.top,i=n-this.lastMouse.x,t=o-this.lastMouse.y;if(this.lastMouse={x:n,y:o},this.mouseWorld=this.camera.screenToWorld(n,o),this.isPanning){Math.hypot(i,t)>1&&(this.panMoved=!0),this.camera.panByScreenDelta(i,t);return}if(this.draggingNodeId!==null){this.postToWorker({type:"edit_move_node",nodeId:this.draggingNodeId,x:this.mouseWorld.x,y:this.mouseWorld.y});return}if(this.draggingHandle&&this.graphData){const r=this.graphData.network.segments.find(d=>d.id===this.draggingHandle.segmentId);if(r){const d=this.draggingHandle.which==="p1"?this.mouseWorld:r.p1,l=this.draggingHandle.which==="p2"?this.mouseWorld:r.p2;this.postToWorker({type:"edit_handles",segmentId:r.id,p1:d,p2:l})}return}this.updateHover(n,o)}),window.addEventListener("mouseup",()=>{this.isPanning&&!this.panMoved&&this.tool==="inspect"&&(this.selectedNodeId=null,this.selectedSegmentId=null,this.onSelectionChange()),this.isPanning=!1,this.draggingNodeId=null,this.draggingHandle=null}),this.canvas.addEventListener("wheel",e=>{e.preventDefault();const s=this.canvas.getBoundingClientRect(),n=e.clientX-s.left,o=e.clientY-s.top,i=e.deltaY<0?1.14:1/1.14;this.camera.zoomAtScreenPoint(i,n,o)},{passive:!1})}updateHover(e,s){if(!this.graphData)return;if(this.tool==="lane_connector"&&this.selectedNodeId!==null&&this.selectedConnectorLaneId!==null){const o=this.findNearestLaneTip(e,s,this.selectedNodeId,!1);this.hoveredConnectorTargetLaneId=(o==null?void 0:o.id)??null}else this.hoveredConnectorTargetLaneId=null;const n=this.findNearestNode(this.mouseWorld.x,this.mouseWorld.y,Math.max(7,13/this.camera.zoom));if(this.hoveredNodeId=(n==null?void 0:n.id)??null,n)this.hoveredSegmentId=null,this.splitPreviewPoint=null;else{const o=this.findNearestSegment(this.mouseWorld.x,this.mouseWorld.y);this.hoveredSegmentId=(o==null?void 0:o.segment.id)??null,this.splitPreviewPoint=this.tool==="split_road"&&o?o.point:null}}handleDrawRoadClick(){const e=this.findNearestNode(this.mouseWorld.x,this.mouseWorld.y,Math.max(8,14/this.camera.zoom)),s=e?{x:e.x,y:e.y}:{...this.mouseWorld};if(!this.drawStart){this.drawStart={nodeId:e==null?void 0:e.id,pos:s},this.drawVia=null;return}if(this.drawSettings.curved&&!this.drawVia){this.drawVia=s;return}if(Math.hypot(s.x-this.drawStart.pos.x,s.y-this.drawStart.pos.y)<5){this.drawStart=null,this.drawVia=null;return}const n=[];for(let i=0;i<this.drawSettings.forwardCount;i++)n.push({role:this.drawSettings.busLane&&i===this.drawSettings.forwardCount-1?"bus":"general"});const o=[];for(let i=0;i<this.drawSettings.backwardCount;i++)o.push({role:this.drawSettings.busLane&&i===this.drawSettings.backwardCount-1?"bus":"general"});this.postToWorker({type:"edit_add_road",start:this.drawStart,end:{nodeId:e==null?void 0:e.id,pos:s},opts:{name:"Calle Propuesta",forwardLanes:n,backwardLanes:o,speedLimit:this.drawSettings.speedKmh/3.6,via:this.drawVia??void 0}}),this.drawStart=null,this.drawVia=null}handleLaneConnectorClick(e,s){if(!this.graphData)return;if(this.selectedNodeId!==null){const o=this.findNearestLaneTip(e,s,this.selectedNodeId,!0);if(o){this.selectedConnectorLaneId=o.id,this.onSelectionChange();return}if(this.selectedConnectorLaneId!==null){const i=this.findNearestLaneTip(e,s,this.selectedNodeId,!1);if(i){const t=this.graphData.turns.find(r=>r.nodeId===this.selectedNodeId&&r.fromLaneId===this.selectedConnectorLaneId&&r.toLaneId===i.id);if(t){this.postToWorker({type:"edit_toggle_turn",nodeId:t.nodeId,fromSegmentId:t.fromSegmentId,fromLaneIndex:t.fromLaneIndex,toSegmentId:t.toSegmentId,toLaneIndex:t.toLaneIndex,enabled:!t.enabled});return}}}}const n=this.findNearestNode(this.mouseWorld.x,this.mouseWorld.y,Math.max(8,15/this.camera.zoom));n&&(this.selectedNodeId=n.id,this.selectedSegmentId=null,this.selectedConnectorLaneId=null,this.onSelectionChange())}findNearestLaneTip(e,s,n,o){if(!this.graphData)return null;let i=null,t=16;for(const r of this.graphData.lanes){if(o?r.toNodeId!==n:r.fromNodeId!==n)continue;const d=o?r.points.length-2:0,l=this.camera.worldToScreen(r.points[d],r.points[d+1]),c=Math.hypot(e-l.x,s-l.y);c<t&&(t=c,i=r)}return i}findNearestNode(e,s,n){if(!this.graphData)return null;let o=null,i=n;for(const t of this.graphData.network.nodes){const r=Math.hypot(t.x-e,t.y-s);r<i&&(i=r,o=t)}return o}findNearestSegment(e,s){if(!this.graphData)return null;const n=this.graphData.network;let o=null,i=Math.max(6,12/this.camera.zoom),t=.5,r={x:e,y:s};for(const d of n.segments){const l=(d.forwardLanes.length+d.backwardLanes.length)*d.laneWidth,c=Math.max(i,l*.6+3);for(let u=0;u<=20;u++){const h=u/20,a=k(d.p0,d.p1,d.p2,d.p3,h),p=Math.hypot(a.x-e,a.y-s);p<c&&p<i+6&&(i=p,o=d,t=h,r=a)}}return o?{segment:o,tNorm:t,point:r}:null}cancelActiveAction(){this.drawStart=null,this.drawVia=null,this.selectedConnectorLaneId=null}}const M=[{id:"inspect",key:"1",label:"Inspect",hint:"Select roads/junctions or drag empty map to pan"},{id:"draw_road",key:"2",label:"Draw Road",hint:"Click start -> (optional curve point) -> end node"},{id:"curve_node",key:"3",label:"Move / Curve",hint:"Drag nodes or Bezier handles (P1/P2) to reshape"},{id:"split_road",key:"4",label:"Split",hint:"Click any road segment to insert an intersection node"},{id:"lane_connector",key:"5",label:"Lanes",hint:"Click junction -> orange incoming lane -> blue outgoing lane"},{id:"signal_editor",key:"6",label:"Signals",hint:"Click junction to toggle Signal/Yield/Roundabout & timings"},{id:"bulldoze",key:"7",label:"Bulldoze",hint:"Click road or junction to demolish live"}];class B{constructor(e,s,n,o){g(this,"running",!0);g(this,"speed",1);g(this,"lastGraph",null);g(this,"abResult",null);g(this,"abLoading",!1);this.root=e,this.editor=s,this.camera=n,this.postToWorker=o,this.renderShell()}setGraph(e){this.lastGraph=e,this.renderInspector()}updateTelemetry(e){const s=o=>this.root.querySelector(`#${o}`),n=(o,i)=>{const t=s(o);t&&(t.textContent=i)};n("kpi-active",String(e.activeVehicles)),n("kpi-trips",String(e.completedTrips)),n("kpi-avg-trip",e.avgTripTimeSec>0?`${e.avgTripTimeSec.toFixed(1)}s`:"—"),n("kpi-avg-wait",e.avgWaitSec>0?`${e.avgWaitSec.toFixed(1)}s`:"—"),n("kpi-throughput",`${e.throughputPerMin.toFixed(0)}/m`),n("kpi-gridlock",String(e.gridlockCount)),n("kpi-reroutes",String(e.rerouteCount)),n("kpi-simtime",`${Math.floor(e.simTime)}s`)}showAbBenchmark(e,s){this.abLoading=!1,this.abResult={baseline:e,proposed:s},this.renderAbModal()}refreshToolAndInspector(){this.root.querySelectorAll("[data-tool]").forEach(o=>{o.classList.toggle("active",o.dataset.tool===this.editor.tool)});const s=M.find(o=>o.id===this.editor.tool),n=this.root.querySelector("#tool-hint");n&&s&&(n.textContent=s.hint),this.renderInspector()}renderShell(){this.root.innerHTML=`
      <header class="topbar">
        <div class="brand">
          <span class="badge-city">CÓRDOBA · AR</span>
          <h1>TrafficFixer</h1>
          <span class="subtitle">Plaza España · Editable Microsim</span>
        </div>

        <div class="sim-controls">
          <button id="btn-play" class="pill primary">Pause</button>
          <div class="seg-group" id="speed-group">
            <button data-speed="1" class="seg active">1x</button>
            <button data-speed="2" class="seg">2x</button>
            <button data-speed="4" class="seg">4x</button>
            <button data-speed="8" class="seg">8x</button>
          </div>
          <label class="slider-wrap" title="Traffic spawn demand">
            <span>Demand</span>
            <input id="demand-slider" type="range" min="0.5" max="8" step="0.5" value="3.4" />
            <strong id="demand-val">3.4/s</strong>
          </label>
          <button id="btn-heatmap" class="pill">Heatmap</button>
          <button id="btn-zoom-overview" class="pill">Overview</button>
          <button id="btn-zoom-closeup" class="pill">Junction Zoom</button>
        </div>

        <div class="ab-actions">
          <button id="btn-ab" class="pill accent">A/B Test vs Baseline</button>
          <button id="btn-reset-city" class="pill danger">Restore Real Córdoba</button>
        </div>
      </header>

      <aside class="panel-right">
        <section class="card telemetry-card">
          <div class="card-head">
            <span>Live Telemetry</span>
            <span id="kpi-simtime" class="mono muted">0s</span>
          </div>
          <div class="kpi-grid">
            <div class="kpi"><span>Active</span><strong id="kpi-active">0</strong></div>
            <div class="kpi"><span>Throughput</span><strong id="kpi-throughput">0/m</strong></div>
            <div class="kpi"><span>Avg Trip</span><strong id="kpi-avg-trip">—</strong></div>
            <div class="kpi"><span>Avg Wait</span><strong id="kpi-avg-wait">—</strong></div>
            <div class="kpi"><span>Completed</span><strong id="kpi-trips">0</strong></div>
            <div class="kpi"><span>Gridlocked</span><strong id="kpi-gridlock">0</strong></div>
            <div class="kpi"><span>Reroutes</span><strong id="kpi-reroutes">0</strong></div>
          </div>
        </section>

        <section class="card inspector-card" id="inspector-card"></section>
      </aside>

      <footer class="dock-wrap">
        <div id="tool-hint" class="tool-hint">Select roads/junctions or drag empty map to pan</div>
        <nav class="tool-dock">
          ${M.map(i=>`<button class="tool-btn ${i.id===this.editor.tool?"active":""}" data-tool="${i.id}">
                <span class="kbd">${i.key}</span>
                <span>${i.label}</span>
              </button>`).join("")}
        </nav>
      </footer>

      <div id="ab-modal-root"></div>
    `,this.root.querySelectorAll("[data-tool]").forEach(i=>{i.addEventListener("click",()=>{this.editor.setTool(i.dataset.tool)})});const e=this.root.querySelector("#btn-play");e.addEventListener("click",()=>{this.running=!this.running,e.textContent=this.running?"Pause":"Play",this.postToWorker({type:"set_running",running:this.running,speedMultiplier:this.speed})}),this.root.querySelectorAll("#speed-group [data-speed]").forEach(i=>{i.addEventListener("click",()=>{this.speed=Number(i.dataset.speed),this.root.querySelectorAll("#speed-group [data-speed]").forEach(t=>t.classList.toggle("active",t===i)),this.postToWorker({type:"set_running",running:this.running,speedMultiplier:this.speed})})});const s=this.root.querySelector("#demand-slider"),n=this.root.querySelector("#demand-val");s.addEventListener("input",()=>{const i=parseFloat(s.value);n.textContent=`${i.toFixed(1)}/s`,this.postToWorker({type:"set_demand",demandRatePerSec:i})});const o=this.root.querySelector("#btn-heatmap");o.addEventListener("click",()=>{this.editor.showHeatmap=!this.editor.showHeatmap,o.classList.toggle("active",this.editor.showHeatmap)}),this.root.querySelector("#btn-zoom-overview").addEventListener("click",()=>{this.camera.focusOn(0,0,1.35)}),this.root.querySelector("#btn-zoom-closeup").addEventListener("click",()=>{this.camera.focusOn(0,0,4.8)}),this.root.querySelector("#btn-ab").addEventListener("click",()=>{this.abLoading=!0,this.renderAbModal(),this.postToWorker({type:"run_ab_benchmark",durationSec:120})}),this.root.querySelector("#btn-reset-city").addEventListener("click",()=>{this.postToWorker({type:"restore_baseline"})}),this.renderInspector()}renderInspector(){const e=this.root.querySelector("#inspector-card");if(!e)return;if(this.editor.tool==="draw_road"){const n=this.editor.drawSettings;e.innerHTML=`
        <div class="card-head"><span>New Road Spec</span></div>
        <div class="form-stack">
          <label>Forward Lanes
            <input id="ds-fwd" type="number" min="0" max="4" value="${n.forwardCount}" />
          </label>
          <label>Backward Lanes
            <input id="ds-bwd" type="number" min="0" max="4" value="${n.backwardCount}" />
          </label>
          <label>Speed Limit (km/h)
            <input id="ds-spd" type="number" min="20" max="90" step="10" value="${n.speedKmh}" />
          </label>
          <label class="row-check">
            <input id="ds-bus" type="checkbox" ${n.busLane?"checked":""} />
            <span>Curb Bus-Only Lane</span>
          </label>
          <label class="row-check">
            <input id="ds-curved" type="checkbox" ${n.curved?"checked":""} />
            <span>3-Click Curved Mode</span>
          </label>
        </div>
      `,e.querySelector("#ds-fwd").onchange=o=>{n.forwardCount=Math.max(0,Math.min(4,Number(o.target.value)))},e.querySelector("#ds-bwd").onchange=o=>{n.backwardCount=Math.max(0,Math.min(4,Number(o.target.value)))},e.querySelector("#ds-spd").onchange=o=>{n.speedKmh=Math.max(20,Math.min(90,Number(o.target.value)))},e.querySelector("#ds-bus").onchange=o=>{n.busLane=o.target.checked},e.querySelector("#ds-curved").onchange=o=>{n.curved=o.target.checked};return}if(!this.lastGraph){e.innerHTML='<div class="muted">Loading Córdoba OSM network...</div>';return}const s=this.lastGraph.network;if(this.editor.selectedNodeId!==null){const n=s.nodes.find(o=>o.id===this.editor.selectedNodeId);if(n){this.renderNodeInspector(e,n);return}}if(this.editor.selectedSegmentId!==null){const n=s.segments.find(o=>o.id===this.editor.selectedSegmentId);if(n){this.renderSegmentInspector(e,n);return}}e.innerHTML=`
      <div class="card-head"><span>Plaza España · Network</span></div>
      <p class="muted small">
        Click any street or intersection to edit lanes, flip one-way, tweak signal phases,
        drop in a roundabout, or draw bypasses.
      </p>
      <div class="mini-stats">
        <div><span>Nodes</span><strong>${s.nodes.length}</strong></div>
        <div><span>Segments</span><strong>${s.segments.length}</strong></div>
        <div><span>Lanes</span><strong>${this.lastGraph.lanes.length}</strong></div>
      </div>
    `}renderNodeInspector(e,s){const n=this.lastGraph.network.segments.filter(r=>r.startNodeId===s.id||r.endNodeId===s.id),o=s.signalPlan;e.innerHTML=`
      <div class="card-head">
        <span>Junction #${s.id}</span>
        <span class="tag">${s.control}</span>
      </div>
      <div class="form-stack">
        <label>Control Type
          <select id="node-ctrl">
            <option value="uncontrolled" ${s.control==="uncontrolled"?"selected":""}>Uncontrolled</option>
            <option value="yield" ${s.control==="yield"?"selected":""}>Yield / Priority</option>
            <option value="signal" ${s.control==="signal"?"selected":""}>Traffic Signal</option>
            <option value="roundabout" ${s.control==="roundabout"?"selected":""}>Roundabout Node</option>
          </select>
        </label>
        ${o?`
          <label class="row-check">
            <input id="sig-actuated" type="checkbox" ${o.actuated?"checked":""} />
            <span>Actuated (Queue-Adaptive)</span>
          </label>
          <div class="phases-list">
            ${o.phases.map((r,d)=>`
              <div class="phase-row">
                <span>${r.id} (${r.greenSegmentIds.length} appr.)</span>
                <input data-phase-idx="${d}" type="number" min="6" max="60" value="${r.durationSec}" />s
              </div>`).join("")}
          </div>`:""}
        ${n.length>=3&&s.control!=="roundabout"?'<button id="btn-make-roundabout" class="pill accent full">Convert to 2-Lane Roundabout</button>':""}
        <button id="btn-del-node" class="pill danger full">Bulldoze Junction</button>
      </div>
    `,e.querySelector("#node-ctrl").onchange=r=>{const d=r.target.value;this.postToWorker({type:"edit_node_control",nodeId:s.id,control:d})};const i=e.querySelector("#sig-actuated");i&&o&&(i.onchange=()=>{const r=structuredClone(o);r.actuated=i.checked,this.postToWorker({type:"edit_node_control",nodeId:s.id,control:"signal",signalPlan:r})}),e.querySelectorAll("[data-phase-idx]").forEach(r=>{r.onchange=()=>{if(!o)return;const d=Number(r.dataset.phaseIdx),l=structuredClone(o);l.phases[d].durationSec=Math.max(6,Math.min(60,Number(r.value))),this.postToWorker({type:"edit_node_control",nodeId:s.id,control:"signal",signalPlan:l})}});const t=e.querySelector("#btn-make-roundabout");t&&(t.onclick=()=>{this.postToWorker({type:"edit_convert_roundabout",nodeId:s.id,radiusMeters:20,ringLanes:2})}),e.querySelector("#btn-del-node").onclick=()=>{this.postToWorker({type:"edit_bulldoze_node",nodeId:s.id})}}renderSegmentInspector(e,s){const n=Math.round(s.speedLimit*3.6),o=s.forwardLanes.some(l=>l.role==="bus")||s.backwardLanes.some(l=>l.role==="bus");e.innerHTML=`
      <div class="card-head">
        <span>${s.name}</span>
        <span class="tag">#${s.id}</span>
      </div>
      <div class="form-stack">
        <label>Forward Lanes
          <input id="seg-fwd" type="number" min="0" max="5" value="${s.forwardLanes.length}" />
        </label>
        <label>Backward Lanes
          <input id="seg-bwd" type="number" min="0" max="5" value="${s.backwardLanes.length}" />
        </label>
        <label>Speed Limit (km/h)
          <input id="seg-spd" type="number" min="20" max="90" step="10" value="${n}" />
        </label>
        <label class="row-check">
          <input id="seg-bus" type="checkbox" ${o?"checked":""} />
          <span>Dedicated Curb Bus Lane</span>
        </label>
        <button id="btn-flip-dir" class="pill full">Flip Direction</button>
        <button id="btn-del-seg" class="pill danger full">Bulldoze Segment</button>
      </div>
    `;const i=(l,c,u)=>{const h=a=>Array.from({length:a},(p,m)=>({role:u&&m===a-1?"bus":"general"}));this.postToWorker({type:"edit_update_segment",segmentId:s.id,patch:{forwardLanes:h(l),backwardLanes:h(c)}})},t=e.querySelector("#seg-fwd"),r=e.querySelector("#seg-bwd"),d=e.querySelector("#seg-bus");t.onchange=()=>i(Number(t.value),Number(r.value),d.checked),r.onchange=()=>i(Number(t.value),Number(r.value),d.checked),d.onchange=()=>i(Number(t.value),Number(r.value),d.checked),e.querySelector("#seg-spd").onchange=l=>{const c=Number(l.target.value);this.postToWorker({type:"edit_update_segment",segmentId:s.id,patch:{speedLimit:c/3.6}})},e.querySelector("#btn-flip-dir").onclick=()=>{this.postToWorker({type:"edit_update_segment",segmentId:s.id,patch:{reverseDirection:!0}})},e.querySelector("#btn-del-seg").onclick=()=>{this.postToWorker({type:"edit_bulldoze_segment",segmentId:s.id})}}renderAbModal(){const e=this.root.querySelector("#ab-modal-root");if(this.abLoading){e.innerHTML=`
        <div class="modal-backdrop">
          <div class="modal-card">
            <h3>Running 120s Deterministic Córdoba Rush-Hour A/B Test...</h3>
            <p class="muted">Simulating fixed-seed demand on Real Plaza España vs. your edited network.</p>
          </div>
        </div>
      `;return}if(!this.abResult){e.innerHTML="";return}const{baseline:s,proposed:n}=this.abResult,o=(i,t,r=!1)=>{if(i<=.001)return"0%";const d=(t-i)/i*100,l=r?d<0:d>0;return`<span class="delta ${Math.abs(d)<1?"neutral":l?"good":"bad"}">${d>=0?"+":""}${d.toFixed(1)}%</span>`};e.innerHTML=`
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="card-head">
            <h3>A/B Benchmark · 120s Identical Demand Seed</h3>
            <button id="ab-close" class="pill">Close</button>
          </div>
          <table class="ab-table">
            <thead>
              <tr><th>Metric</th><th>Real Plaza España</th><th>Your Redesign</th><th>Delta</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>Completed Trips</td>
                <td>${s.completedTrips}</td>
                <td>${n.completedTrips}</td>
                <td>${o(s.completedTrips,n.completedTrips)}</td>
              </tr>
              <tr>
                <td>Avg Trip Time</td>
                <td>${s.avgTripTimeSec.toFixed(1)}s</td>
                <td>${n.avgTripTimeSec.toFixed(1)}s</td>
                <td>${o(s.avgTripTimeSec,n.avgTripTimeSec,!0)}</td>
              </tr>
              <tr>
                <td>Avg Wait / Delay</td>
                <td>${s.avgWaitSec.toFixed(1)}s</td>
                <td>${n.avgWaitSec.toFixed(1)}s</td>
                <td>${o(s.avgWaitSec,n.avgWaitSec,!0)}</td>
              </tr>
              <tr>
                <td>Throughput</td>
                <td>${s.throughputPerMin.toFixed(0)}/min</td>
                <td>${n.throughputPerMin.toFixed(0)}/min</td>
                <td>${o(s.throughputPerMin,n.throughputPerMin)}</td>
              </tr>
              <tr>
                <td>Gridlocked at End</td>
                <td>${s.gridlockCount}</td>
                <td>${n.gridlockCount}</td>
                <td>${o(s.gridlockCount,n.gridlockCount,!0)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `,e.querySelector("#ab-close").addEventListener("click",()=>{this.abResult=null,this.renderAbModal()})}}const x=document.getElementById("sim-canvas"),O=document.getElementById("hud-root"),S=new A,F=new q(x),C=new Worker(new URL("/assets/simWorker-eNxrOH03.js",import.meta.url),{type:"module"}),I=f=>C.postMessage(f);let v;const w=new H(x,S,I,()=>{v==null||v.refreshToolAndInspector()});v=new B(O,w,S,I);let N=null,P=null,W=[],z=null;C.onmessage=f=>{const e=f.data;e.type==="graph_sync"?(N=e.payload,w.setGraphData(e.payload),v.setGraph(e.payload)):e.type==="frame"?(P=e.vehicles,W=e.signals,z=e.telemetry,v.updateTelemetry(e.telemetry)):e.type==="ab_result"&&v.showAbBenchmark(e.baseline,e.proposed)};function _(){const f=window.devicePixelRatio||1,e=window.innerWidth,s=window.innerHeight;x.width=Math.floor(e*f),x.height=Math.floor(s*f),S.resize(e,s)}window.addEventListener("resize",_);_();window.addEventListener("keydown",f=>{if(f.target instanceof HTMLInputElement||f.target instanceof HTMLSelectElement)return;const e={1:"inspect",2:"draw_road",3:"curve_node",4:"split_road",5:"lane_connector",6:"signal_editor",7:"bulldoze"};e[f.key]?w.setTool(e[f.key]):f.key==="Escape"&&w.cancelActiveAction()});function $(){F.render(S,N,P,W,z,w.getOverlayState()),requestAnimationFrame($)}I({type:"init"});requestAnimationFrame($);

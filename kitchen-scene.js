/* The kitchen screen's moving scenes, for the Seasons look: Christmas, winter, spring, summer and fall.
   index.html loads this only when a tablet shows one. Everything is drawn here, no pictures to download.
   Three layers: a still picture behind the cards (repainted only when something changes), the air (snow, sleigh, birds)
   also behind the cards, and a strip in front along the bottom where everyone runs around. A fourth, still, holds the
   snow on top of the cards. It draws 30 times a second at most and lowers its own quality on a slow tablet.
   Written without optional chaining, roundRect or other newer pieces, so an older iPad runs it. */
(function(){
'use strict';
var TAU=Math.PI*2, R=Math.random;
function rnd(a,b){ return a+R()*(b-a); }
function pick(a){ return a[Math.floor(R()*a.length)]; }
function clamp(v,a,b){ return v<a?a:v>b?b:v; }
function ease(t){ return t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2; }
function mix(a,b,k){ function p(x){ var n=parseInt(x.slice(1),16); return [n>>16&255,n>>8&255,n&255]; } var A=p(a),B=p(b);
  return 'rgb('+A.map(function(v,i){ return Math.round(v*(1-k)+B[i]*k); }).join(',')+')'; }
/* a repeatable random, so the still picture is the same every time it is painted */
function seeded(s){ return function(){ s=(s*16807)%2147483647; return (s-1)/2147483646; }; }

/* ---------- drawing helpers ---------- */
function circ(c,x,y,r,f){ c.beginPath(); c.arc(x,y,Math.max(0,r),0,TAU); c.fillStyle=f; c.fill(); }
function oval(c,x,y,rx,ry,f,a){ c.beginPath(); c.ellipse(x,y,Math.max(0,rx),Math.max(0,ry),a||0,0,TAU); c.fillStyle=f; c.fill(); }
function box(c,x,y,w,h,r,f){ r=Math.min(r,w/2,h/2); c.beginPath(); c.moveTo(x+r,y); c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r); c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath(); if(f){ c.fillStyle=f; c.fill(); } }
function poly(c,p,f){ c.beginPath(); c.moveTo(p[0],p[1]); for(var i=2;i<p.length;i+=2) c.lineTo(p[i],p[i+1]); c.closePath(); c.fillStyle=f; c.fill(); }
function line(c,p,w,s){ c.beginPath(); c.moveTo(p[0],p[1]); for(var i=2;i<p.length;i+=2) c.lineTo(p[i],p[i+1]); c.lineWidth=w; c.strokeStyle=s; c.lineCap='round'; c.lineJoin='round'; c.stroke(); }
function curve(c,x0,y0,cx,cy,x1,y1,w,s){ c.beginPath(); c.moveTo(x0,y0); c.quadraticCurveTo(cx,cy,x1,y1); c.lineWidth=w; c.strokeStyle=s; c.lineCap='round'; c.stroke(); }
function ball(c,x,y,r,a,b){ var g=c.createRadialGradient(x-r*.35,y-r*.45,r*.15,x,y,r*1.05); g.addColorStop(0,a); g.addColorStop(1,b); circ(c,x,y,r,g); }
function shadow(c,w,lift){ oval(c,0,1,w*(1-clamp(lift/90,0,.6)),4.5,'rgba(20,40,70,'+(.2-clamp(lift/500,0,.13))+')'); }
function flake(c,x,y,r,a,col){ c.save(); c.translate(x,y); c.rotate(a); c.beginPath(); for(var i=0;i<6;i++){ c.rotate(TAU/6); c.moveTo(0,0); c.lineTo(0,-r); c.moveTo(0,-r*.6); c.lineTo(r*.28,-r*.86); c.moveTo(0,-r*.6); c.lineTo(-r*.28,-r*.86); } c.lineWidth=Math.max(1,r*.13); c.strokeStyle=col; c.lineCap='round'; c.stroke(); c.restore(); }
function hatSanta(c,x,y,s,a){ c.save(); c.translate(x,y); c.rotate(a||0); c.scale(s,s);
  c.beginPath(); c.moveTo(-15,0); c.quadraticCurveTo(-13,-25,4,-28); c.quadraticCurveTo(18,-28,24,-12); c.quadraticCurveTo(15,-18,12,-13); c.lineTo(15,0); c.closePath(); c.fillStyle='#D3282F'; c.fill();
  c.beginPath(); c.moveTo(12,-13); c.quadraticCurveTo(15,-18,24,-12); c.quadraticCurveTo(17,-22,8,-20); c.closePath(); c.fillStyle='#A81C25'; c.fill();
  box(c,-18,-6,36,10,5,'#FFFFFF'); circ(c,24,-10,5.5,'#FFFFFF'); c.restore(); }
function hatTop(c,x,y,s,a,band){ c.save(); c.translate(x,y); c.rotate(a||0); c.scale(s,s); box(c,-13,-25,26,26,3,'#2A2F3C'); box(c,-13,-9,26,7,0,band); box(c,-20,-3,40,6,3,'#2A2F3C'); c.restore(); }
function hatWool(c,x,y,s,a,col){ c.save(); c.translate(x,y); c.rotate(a||0); c.scale(s,s); c.beginPath(); c.moveTo(-16,0); c.quadraticCurveTo(-16,-24,0,-24); c.quadraticCurveTo(16,-24,16,0); c.closePath(); c.fillStyle=col; c.fill(); box(c,-18,-7,36,10,5,'#FFFFFF'); circ(c,0,-25,6,'#FFFFFF'); c.restore(); }
function hatSun(c,x,y,s,a,col){ c.save(); c.translate(x,y); c.rotate(a||0); c.scale(s,s); oval(c,0,0,24,6,'#EFD08A'); c.beginPath(); c.moveTo(-13,0); c.quadraticCurveTo(-13,-17,0,-17); c.quadraticCurveTo(13,-17,13,0); c.closePath(); c.fillStyle='#F5DC9E'; c.fill(); box(c,-13,-5,26,5,1,col); c.restore(); }

/* ---------- who lives here. Each is drawn standing on 0,0 and facing right; o.p = steps so far, o.go = moving ---------- */
function snowman(c,o,t){
  var run=o.go?1:0, s=Math.sin(o.p), sq=o.go?Math.abs(s)*.05:Math.sin(t*2+o.seed)*.012, lean=o.go?.1:o.lean||0, up=o.lift||0;
  shadow(c,30,up); c.save(); c.translate(0,-up);
  // boots
  var b1=run*s*13, b2=-b1, l1=run*Math.max(0,Math.cos(o.p))*9, l2=run*Math.max(0,-Math.cos(o.p))*9;
  box(c,-17+b2,-9-l2,21,10,5,'#3B2A28'); box(c,-3+b1,-9-l1,21,10,5,'#523A36');
  c.translate(0,-5-run*Math.abs(s)*5); c.rotate(lean); c.scale(1+sq,1-sq);
  // the arm behind
  var A=o.arm||0;
  line(c,[-14,-62,-32,-66+run*s*12,-40,-76+run*s*18],3.4,'#6B4A35'); line(c,[-34,-69+run*s*13,-43,-66+run*s*14],2.6,'#6B4A35');
  ball(c,0,-28,29,'#FFFFFF','#CFDEEE'); ball(c,1,-60,22.5,'#FFFFFF','#D3E1F0');
  circ(c,9,-56,2.4,'#39414F'); circ(c,10,-66,2.4,'#39414F'); circ(c,11,-34,2.6,'#39414F');
  // head
  c.save(); c.translate(1,-78); c.rotate(o.nod||0); ball(c,1,-12,16.5,'#FFFFFF','#D6E3F1');
  var bl=(t+o.seed*3)%4.2<.13;
  if(o.dizzy){ line(c,[1,-19,6,-14],2,'#2A2F3C'); line(c,[6,-19,1,-14],2,'#2A2F3C'); line(c,[10,-19,15,-14],2,'#2A2F3C'); line(c,[15,-19,10,-14],2,'#2A2F3C'); }
  else if(bl){ line(c,[1,-16,6,-16],2,'#2A2F3C'); line(c,[10,-16,14,-16],2,'#2A2F3C'); }
  else { circ(c,4,-16,2.5,'#2A2F3C'); circ(c,12,-16,2.5,'#2A2F3C'); circ(c,4.8,-16.9,.8,'#fff'); circ(c,12.8,-16.9,.8,'#fff'); }
  circ(c,0,-9,3,'rgba(244,140,150,.45)'); circ(c,14,-8.5,2.4,'rgba(244,140,150,.45)');
  poly(c,[8,-13.5,25,-9.5,8,-8],'#F0822F'); poly(c,[8,-10.4,25,-9.5,8,-8],'#D96A1D');
  if(o.dizzy) circ(c,8,-3.4,2.2,'#2A2F3C'); else { c.beginPath(); c.arc(6.5,-7,5.4,.35,2.3); c.lineWidth=1.7; c.strokeStyle='#2A2F3C'; c.stroke(); }
  if(!o.noHat){ if(o.hat==='santa') hatSanta(c,-1,-23,.82,-.12); else if(o.hat==='top') hatTop(c,-1,-24,.85,-.1,o.col); else hatWool(c,0,-22,.92,-.08,o.col); }
  c.restore();
  // scarf in the person's color
  box(c,-16,-82,34,9,4.5,o.col); c.save(); c.translate(-11,-76); c.rotate(run?.9+s*.15:.12+Math.sin(t*1.7+o.seed)*.05); box(c,-4.5,0,9.5,23,3,o.dk); box(c,-4.5,17,9.5,2.6,0,'rgba(255,255,255,.55)'); c.restore();
  // the arm in front: swings, waves or throws
  var ax=14, ay=-64, an=run?-.1-s*.6:A?-A:.35+Math.sin(t*1.5+o.seed)*.05, L=29, ex=ax+Math.cos(an)*L, ey=ay+Math.sin(an)*L;
  line(c,[ax,ay,ex,ey],3.6,'#7D583F'); line(c,[ex-Math.cos(an)*7,ey-Math.sin(an)*7,ex+Math.cos(an+.9)*6,ey+Math.sin(an+.9)*6],2.6,'#7D583F'); line(c,[ex-Math.cos(an)*7,ey-Math.sin(an)*7,ex+Math.cos(an-.9)*6,ey+Math.sin(an-.9)*6],2.6,'#7D583F');
  if(o.hold) ball(c,ex+5,ey-4,7,'#FFFFFF','#C9DAEC');
  c.restore();
}
function ginger(c,o,t){
  var s=Math.sin(o.p), up=o.go?Math.abs(s)*7:0, B='#B9713A', D='#93552A', W='#FFF6E9'; shadow(c,17,up); c.save(); c.translate(0,-up); c.rotate(o.go?.1:0);
  function limb(x,y,a,l,w){ c.save(); c.translate(x,y); c.rotate(a); box(c,-w/2,-3,w,l,w/2,B); c.lineWidth=1.8; c.strokeStyle=W; c.beginPath(); c.moveTo(-w/2+1.5,l-9); c.quadraticCurveTo(-w/4,l-12,0,l-9); c.quadraticCurveTo(w/4,l-6,w/2-1.5,l-9); c.stroke(); c.restore(); }
  limb(-7,-22,o.go?s*.85:.12,24,12); limb(-10,-42,o.go?-s*1.1+.4:.7,22,10);
  box(c,-13,-49,26,32,12,B); limb(7,-22,o.go?-s*.85:-.12,24,12);
  circ(c,0,-61,17,B); c.beginPath(); c.arc(0,-61,17,.5,2.6); c.lineWidth=2; c.strokeStyle=D; c.globalAlpha=.5; c.stroke(); c.globalAlpha=1;
  circ(c,-3,-65,2.3,'#3A2114'); circ(c,8,-65,2.3,'#3A2114'); c.beginPath(); c.arc(2.5,-60,6,.3,2.8); c.lineWidth=2; c.strokeStyle=W; c.stroke(); circ(c,-8,-59,2.6,'rgba(226,92,80,.55)'); circ(c,12,-59,2.2,'rgba(226,92,80,.55)');
  circ(c,2,-41,2.8,'#D3282F'); circ(c,2,-31,2.8,'#2F9E5B'); box(c,-11,-50,24,5,2.5,'#D3282F');
  limb(10,-42,o.go?s*1.1-.4:-.7-Math.max(0,Math.sin(t*9))*(o.wave||0),22,10);
  c.restore();
}
function dog(c,o,t){
  var s=Math.sin(o.p), k=Math.cos(o.p), up=o.go?Math.max(0,s)*9:0, B=o.coat||'#C98B4E', D=mix(B[0]==='#'?B:'#C98B4E','#3A2212',.25), L='#F6E7D2'; shadow(c,29,up); c.save(); c.translate(0,-up); c.rotate(o.go?s*.07:0);
  function leg(x,a,f){ c.save(); c.translate(x,-22); c.rotate(a); box(c,-4,-2,8,o.go?22:24,4,f); box(c,-4,o.go?14:16,10,7,3.5,L); c.restore(); }
  leg(-17,o.go?s*.95:0,D); leg(15,o.go?-s*.95:0,D);
  c.save(); c.translate(-24,-34); c.rotate(-.9+Math.sin(t*16)*.35); box(c,-20,-4,23,8,4,B); circ(c,-18,0,4,L); c.restore();
  box(c,-28,-41,54,24,12,B); oval(c,2,-20,18,6,L);
  leg(-21,o.go?-k*.95:0,B); leg(19,o.go?k*.95:0,B);
  c.save(); c.translate(24,-44); c.rotate(o.go?-s*.08:Math.sin(t*2)*.04);
  oval(c,-1,8,11,13,B,-.5); circ(c,6,-5,14,B); oval(c,17,0,10,7,L); oval(c,25,-3.6,3.8,3,'#33231C'); circ(c,10,-9,2.3,'#33231C'); circ(c,10.7,-9.8,.8,'#fff');
  c.beginPath(); c.moveTo(12,5); c.quadraticCurveTo(17,8,22,4); c.lineWidth=1.6; c.strokeStyle='#33231C'; c.stroke(); box(c,14,5.5,6,8+Math.sin(t*12)*1.6,3,'#EE7C86');
  c.save(); c.translate(0,-12); c.rotate(.35+(o.go?s*.3:0)); oval(c,-3,9,6,12,D); c.restore();
  if(o.hat==='santa') hatSanta(c,4,-17,.62,-.2); else if(o.hat==='wool') hatWool(c,4,-16,.6,-.1,o.col||'#24606E');
  c.restore(); box(c,14,-44,15,5.5,2.5,o.col||'#D3282F'); c.restore();
}
function cat(c,o,t){
  var s=Math.sin(o.p), k=Math.cos(o.p), up=o.go?Math.max(0,s)*6:0, B=o.coat||'#6C7280', L='#F2EFEA'; shadow(c,24,up); c.save(); c.translate(0,-up);
  function leg(x,a){ c.save(); c.translate(x,-18); c.rotate(a); box(c,-3.4,-2,6.8,20,3.4,B); box(c,-3.4,13,8,5,2.5,L); c.restore(); }
  leg(-14,o.go?s*.8:0); leg(13,o.go?-s*.8:0); curve(c,-22,-28,-40,-30,-36+Math.sin(t*2.4)*5,-54,6.5,B); box(c,-25,-35,47,19,9.5,B); leg(-18,o.go?-k*.8:0); leg(17,o.go?k*.8:0);
  poly(c,[12,-49,14,-62,23,-53],B); poly(c,[26,-54,34,-62,35,-48],B); circ(c,24,-43,13,B); oval(c,28,-38,7,5,L); circ(c,22,-45,2.2,'#24311F'); circ(c,31,-45,2.2,'#24311F'); poly(c,[26,-41.5,30.5,-41.5,28.2,-39],'#E58A92');
  if(o.hat==='santa') hatSanta(c,23,-54,.55,-.1); box(c,12,-33,14,4.6,2.3,o.col||'#D3282F'); c.restore();
}
function penguin(c,o,t){
  if(o.slide){ shadow(c,28,2); c.save(); c.translate(0,-15); c.rotate(.04+Math.sin(t*9)*.03); oval(c,0,0,29,14,'#2C3A52'); oval(c,4,5,23,8,'#FFFFFF'); circ(c,25,-5,11.5,'#2C3A52'); oval(c,29,-3,7,6.5,'#fff'); circ(c,28,-7,1.9,'#1B2230'); poly(c,[35,-5,44,-2,35,1],'#F39B2F'); oval(c,-4,-8,15,5,'#1F2A3E',-.35); poly(c,[-26,-2,-37,-7,-35,2],'#F39B2F'); poly(c,[-26,3,-37,3,-33,9],'#F39B2F'); box(c,12,-9,7,16,3,o.col); c.restore(); return; }
  var s=Math.sin(o.p); shadow(c,17,0); c.save(); c.rotate(o.go?s*.13:0); oval(c,-6+(o.go?s*3:0),-2,8,3.6,'#F39B2F'); oval(c,8-(o.go?s*3:0),-2,8,3.6,'#F39B2F'); oval(c,0,-26,18,25,'#2C3A52'); oval(c,4,-23,13,20,'#fff'); circ(c,1,-52,13.5,'#2C3A52'); oval(c,6,-50,8.5,8,'#fff'); circ(c,7,-54,2.1,'#1B2230'); poly(c,[13,-52,23,-48.5,13,-46],'#F39B2F'); oval(c,-13,-28,5,14,'#1F2A3E',.35+(o.go?s*.2:0)); box(c,-12,-43,27,7,3.5,o.col); hatWool(c,0,-61,.6,-.08,o.col); c.restore();
}
function bunny(c,o,t){
  var h=o.go?(o.p/Math.PI)%1:0, up=o.go?Math.sin(h*Math.PI)*24:0, st=o.go?Math.sin(h*Math.PI)*.12:Math.sin(t*2.4+o.seed)*.015, a=o.go?(h-.5)*.45:0, B=o.coat||'#F4EDE4', D=mix(B,'#8C6A55',.22); up+=o.lift||0;
  shadow(c,23,up); c.save(); c.translate(0,-up); c.rotate(a); c.scale(1+st,1-st);
  circ(c,-24,-17,7.5,'#FFFFFF'); oval(c,-7,-19,22,18,B); oval(c,-12,-6,14,7,D,o.go?.4:0); oval(c,-10,-13,12,11,mix(B,'#8C6A55',.1)); box(c,6,-13,8,14,4,B); box(c,11,-13,8,14,4,D);
  var tw=(t+o.seed)%3.6<.35?Math.sin(t*30)*.12:0;
  c.save(); c.translate(13,-44); c.rotate(-.35-a*1.3+tw); oval(c,0,-16,5.6,18,D); oval(c,0,-15,2.8,13,'#EFB5B4'); c.restore(); c.save(); c.translate(19,-45); c.rotate(.02-a*1.3-tw); oval(c,0,-16,5.8,18.5,B); oval(c,.6,-15,3,13.5,'#F5C3C1'); c.restore();
  circ(c,17,-34,14,B); oval(c,23,-29,7.5,6,'#FFFFFF'); circ(c,21,-37,2.5,'#35241F'); circ(c,21.8,-38,.9,'#fff'); oval(c,30,-32,2.4,1.9,'#E58A92'); circ(c,17,-29,3,'rgba(240,140,140,.4)');
  box(c,4,-25,21,6.5,3,o.col); poly(c,[7,-20,18,-20,10,-9],o.dk); c.restore();
}
function duck(c,o,t){ var s=Math.sin(o.p), k=o.small?.55:1; c.save(); c.scale(k,k); shadow(c,20,0); c.rotate(s*.06); box(c,-3+s*4,-8,4,8,2,'#F08A24'); box(c,5-s*4,-8,4,8,2,'#F08A24'); var B=o.small?'#F9D54A':'#FFFFFF', D=o.small?'#EBBE2C':'#DDE6EA';
  poly(c,[-20,-25,-32,-33,-22,-14],B); oval(c,-2,-19,22,14,B); oval(c,-6,-21,13,8,D,-.15); circ(c,16,-38,11,B); box(c,8,-37,11,16,5,B); poly(c,[24,-40,37,-36,24,-32],'#F39B2F'); circ(c,18,-41,2,'#2A2F3C'); c.restore(); }
function squirrel(c,o,t){
  var h=o.go?(o.p/Math.PI)%1:0, up=(o.go?Math.sin(h*Math.PI)*14:0)+(o.lift||0), a=o.go?(h-.5)*.35:0, B='#C0672E', D='#97491D', L='#F8E6CF'; shadow(c,22,up); c.save(); c.translate(0,-up); c.rotate(a);
  var w=Math.sin(t*2.2+o.seed)*.05+(o.go?-.3:0); c.save(); c.translate(-14,-10); c.rotate(w); c.beginPath(); c.moveTo(0,4); c.bezierCurveTo(-34,8,-40,-32,-20,-48); c.bezierCurveTo(-6,-60,12,-48,2,-37); c.bezierCurveTo(-7,-40,-13,-31,-6,-20); c.closePath(); c.fillStyle=B; c.fill(); curve(c,-10,-2,-26,-22,-12,-44,5,'rgba(255,225,190,.35)'); c.restore();
  oval(c,-3,-17,16,17,B); oval(c,4,-15,9,12,L); oval(c,-7,-5,13,6.5,D,o.go?.3:0); poly(c,[3,-49,5,-61,14,-51],D); poly(c,[12,-50,18,-61,22,-48],B); circ(c,12,-39,13,B); oval(c,18,-34,7.5,6,L); circ(c,16,-42,2.5,'#2F1B12'); circ(c,16.8,-43,.9,'#fff'); oval(c,25,-37,2.4,2,'#2F1B12');
  box(c,-3,-30,22,6.5,3,o.col); c.save(); c.translate(1,-27); c.rotate(.2); box(c,-3,0,7,14,2.5,o.dk); c.restore();
  var A=o.arm?-o.arm:.3; line(c,[7,-20,7+Math.cos(A)*13,-20+Math.sin(A)*13],5.5,D); if(o.hold||(!o.go&&!o.arm)) acorn(c,10+Math.cos(A)*14,-21+Math.sin(A)*14,.9);
  c.restore();
}
function acorn(c,x,y,s,a){ c.save(); c.translate(x,y); c.rotate(a||0); c.scale(s,s); oval(c,0,2,5,6.5,'#D79A4B'); c.beginPath(); c.arc(0,-1,6,Math.PI,0); c.closePath(); c.fillStyle='#7A4A26'; c.fill(); box(c,-1,-10,2,4,1,'#7A4A26'); c.restore(); }
function crab(c,o,t){
  var s=Math.sin(o.p), up=(o.go?Math.abs(s)*3:0)+(o.lift||0), B='#EC5F43', D='#C44329'; shadow(c,27,up); c.save(); c.translate(0,-up);
  for(var i=0;i<3;i++) for(var k=-1;k<2;k+=2){ var j=o.go?Math.sin(o.p+i*2+(k>0?1:0))*4:0; line(c,[k*14,-13,k*(25+i*3),-16+i*4+j*.4,k*(24+i*4)+j,0-(i===0?1:0)],3.6,D); }
  function claw(k,a){ c.save(); c.translate(k*20,-20); c.scale(k,1); c.rotate(a); line(c,[0,0,9,-7],5,D); c.translate(13,-12); c.beginPath(); c.arc(0,0,9,-1.1,4.2); c.lineTo(1,-1); c.closePath(); c.fillStyle=B; c.fill(); c.restore(); }
  claw(-1,Math.sin(t*2+o.seed)*.12); claw(1,o.arm?-.8*o.arm:Math.sin(t*2+o.seed+1)*.12);
  line(c,[-7,-26,-8,-37],3,D); line(c,[7,-26,8,-37],3,D); oval(c,0,-18,24,14,B); oval(c,-5,-23,13,5,'rgba(255,255,255,.22)',-.1);
  circ(c,-8,-39,5.2,'#fff'); circ(c,8,-39,5.2,'#fff'); circ(c,-6.6,-39,2.5,'#2A2F3C'); circ(c,9.4,-39,2.5,'#2A2F3C'); c.beginPath(); c.arc(1,-17,6.5,.25,2.9); c.lineWidth=2; c.strokeStyle='#7E2413'; c.stroke(); hatSun(c,0,-46.5,.84,Math.sin(t*2+o.seed)*.03,o.col); c.restore();
}
function hedgehog(c,o,t){ var s=Math.sin(o.p); shadow(c,22,0); c.save(); c.translate(0,-Math.abs(s)*2); box(c,-10+s*3,-6,6,7,3,'#C99A6E'); box(c,6-s*3,-6,6,7,3,'#C99A6E'); c.beginPath(); for(var i=0;i<=11;i++){ var a=Math.PI+i/11*Math.PI, r=i%2?25:19; c.lineTo(-3+Math.cos(a)*r,-7+Math.sin(a)*r); } c.closePath(); c.fillStyle='#6B4A38'; c.fill(); oval(c,12,-10,13,9,'#E2BC92'); circ(c,25,-10,2.8,'#2F1B12'); circ(c,15,-14,2,'#2F1B12'); circ(c,8,-18,4,'#C99A6E'); leaf(c,-8,-27,8,.5,'#E07A2C'); c.restore(); }
function turkey(c,o,t){ var s=Math.sin(o.p), F=['#C2461F','#E0852B','#F2B53C','#8E3B1C','#E0852B','#F2B53C','#C2461F']; shadow(c,22,0); c.save(); c.translate(0,-10-Math.abs(s)*2); line(c,[-3,0,-3+s*7,10],3,'#E0852B'); line(c,[5,0,5-s*7,10],3,'#E0852B'); for(var i=0;i<7;i++){ c.save(); c.translate(-7,-14); c.rotate(-1.75+i*.42+Math.sin(t*3)*.03); oval(c,0,-25,7.5,20,F[i]); circ(c,0,-39,3.4,'rgba(255,240,210,.7)'); c.restore(); } circ(c,-1,-13,18,'#7A4528'); oval(c,-4,-12,10,8,'#5F331C'); box(c,9,-39,9,26,4.5,'#7A4528'); circ(c,15,-41,8.5,'#8C5232'); circ(c,17,-43,2,'#fff'); circ(c,17.5,-43,1.2,'#1B1B1B'); poly(c,[22,-43,31,-39,22,-37],'#F2B53C'); oval(c,22,-33,2.6,6,'#D3282F'); c.restore(); }
function leaf(c,x,y,r,a,col){ c.save(); c.translate(x,y); c.rotate(a); c.beginPath(); c.moveTo(0,-r); c.quadraticCurveTo(r*.95,-r*.2,0,r); c.quadraticCurveTo(-r*.95,-r*.2,0,-r); c.fillStyle=col; c.fill(); c.beginPath(); c.moveTo(0,-r*.7); c.lineTo(0,r*1.35); c.lineWidth=Math.max(.8,r*.12); c.strokeStyle='rgba(90,40,10,.45)'; c.stroke(); c.restore(); }
function butterfly(c,x,y,s,t,col){ var f=.35+Math.abs(Math.sin(t*11))*.65; c.save(); c.translate(x,y); c.scale(s,s); c.rotate(.2); [[-1],[1]].forEach(function(k){ c.save(); c.scale(k[0]*f,1); oval(c,7,-5,7,8,col,.5); oval(c,5,6,5,6,col,-.4); circ(c,8,-6,2.4,'rgba(255,255,255,.7)'); c.restore(); }); box(c,-1.2,-7,2.4,15,1.2,'#3B2F3B'); c.restore(); }
function gift(c,x,y,s,a,col,rib){ c.save(); c.translate(x,y); c.rotate(a||0); c.scale(s,s); box(c,-12,-20,24,20,2.5,col); box(c,-13.5,-23,27,7,2,mix(col,'#FFFFFF',.14)); box(c,-2.5,-23,5,23,0,rib); oval(c,-5.5,-26,5.5,3.4,rib,.5); oval(c,5.5,-26,5.5,3.4,rib,-.5); c.restore(); }
function beachball(c,x,y,r,a){ c.save(); c.translate(x,y); c.rotate(a); var K=['#E8483C','#FFFFFF','#2C8FD1','#FFFFFF','#F6C02F','#FFFFFF']; for(var i=0;i<6;i++){ c.beginPath(); c.moveTo(0,0); c.arc(0,0,r,i*TAU/6,(i+1)*TAU/6); c.closePath(); c.fillStyle=K[i]; c.fill(); } circ(c,0,0,r*.2,'#FFFFFF'); c.restore(); circ(c,x-r*.3,y-r*.35,r*.24,'rgba(255,255,255,.35)'); }
function train(c,o,t){
  function wheel(x,r){ c.save(); c.translate(x,-r); circ(c,0,0,r,'#2F3645'); circ(c,0,0,r*.66,'#D9A441'); c.rotate(o.p*.9); line(c,[-r*.6,0,r*.6,0],2,'#2F3645'); line(c,[0,-r*.6,0,r*.6],2,'#2F3645'); c.restore(); }
  var j=Math.sin(t*14)*.7, C=['#2E8B57','#2B6CB0','#C98A1B'];
  oval(c,-86,2,152,5,'rgba(20,40,70,.16)'); c.save(); c.translate(0,j);
  for(var i=0;i<3;i++){ var x=-62-i*62; line(c,[x+24,-13,x+40,-13],4,'#2F3645');
    if(i===0){ gift(c,x-12,-30,.95,-.05,'#D3282F','#FFE29A'); gift(c,x+11,-30,.8,.06,'#7B4DB5','#FFFFFF'); } else if(i===1){ tree(c,x,-28,44,1,t); } else { oval(c,x-6,-34,12,13,'#A9713F'); circ(c,x-14,-46,5,'#A9713F'); circ(c,x+2,-46,5,'#A9713F'); circ(c,x-6,-42,10,'#B9814C'); oval(c,x-4,-38,5,4,'#F0D9B5'); circ(c,x-9,-44,1.6,'#2F1B12'); circ(c,x-1,-44,1.6,'#2F1B12'); circ(c,x-3,-39,1.6,'#2F1B12'); gift(c,x+14,-30,.75,0,'#2FA3A0','#FFFFFF'); }
    box(c,x-27,-34,54,23,5,C[i]); box(c,x-27,-34,54,6,3,'#FFFFFF'); box(c,x-20,-22,40,4,2,'rgba(255,255,255,.5)'); }
  box(c,-30,-52,30,42,4,'#C22A2F'); box(c,-34,-58,39,9,4,'#2F3645'); box(c,-24,-46,18,16,3,o.night?'#FFE08A':'#CFE8F5'); box(c,-4,-37,44,27,10,'#D3363B'); box(c,6,-37,5,27,0,'#F2C24B'); box(c,24,-37,5,27,0,'#F2C24B'); box(c,24,-57,11,22,2,'#2F3645'); box(c,20,-61,19,7,3,'#F2C24B'); circ(c,41,-24,6,'#FFE9A8'); poly(c,[38,-12,54,0,34,0],'#F2C24B'); c.restore();
  wheel(-20,11); wheel(8,8); wheel(28,8); for(i=0;i<3;i++){ wheel(-78-i*62,7.5); wheel(-46-i*62,7.5); }
}
function sleigh(c,o,t){ // Santa in front of nobody: the reindeer pull to the right
  function deer(x,y,ph,nose){ c.save(); c.translate(x,y); var s=Math.sin(t*9+ph), B='#9A673C', D='#7A4C28'; line(c,[-9,3,-15-s*5,13],3,D); line(c,[8,3,14+s*5,12],3,D); line(c,[-7,4,-9+s*6,15],3,B); line(c,[6,4,9-s*6,15],3,B); oval(c,0,0,14,7.5,B); circ(c,-14,-3,3,'#F4E6D4'); line(c,[10,-3,17,-14],6.5,B); oval(c,21,-17,7,4.6,B,.15); circ(c,27.5,-16,nose?3:1.8,nose?'#F0322E':'#33231C'); if(nose) circ(c,27.5,-16,8,'rgba(255,70,60,.25)'); circ(c,20,-19,1.3,'#22150C'); line(c,[16,-20,11,-31,8,-34],1.9,'#D8BE98'); line(c,[12,-28,16,-33],1.9,'#D8BE98'); line(c,[18,-21,18,-31,21,-35],1.9,'#D8BE98'); box(c,7,-9,5,12,2,'#D3282F'); c.restore(); }
  c.save(); c.rotate(-.05+Math.sin(t*1.3)*.03); var b=Math.sin(t*2.4)*2;
  curve(c,24,-8,90,-2,220,-14,1.6,'#D9A441'); 
  // sack and Santa
  c.save(); c.translate(0,b); circ(c,-24,-28,16,'#8C5A34'); circ(c,-18,-36,9,'#8C5A34'); gift(c,-27,-38,.6,-.3,'#2E8B57','#FFE29A'); gift(c,-13,-42,.5,.25,'#2B6CB0','#FFFFFF');
  oval(c,6,-21,14,16,'#D3282F'); box(c,-6,-18,24,5,1,'#2A2F3C'); box(c,14,-24+Math.sin(t*5)*1.5,20,7,3.5,'#D3282F'); circ(c,35,-20.5+Math.sin(t*5)*1.5,4,'#FFFFFF'); circ(c,8,-40,9,'#F2C6A5'); c.beginPath(); c.moveTo(-1,-41); c.quadraticCurveTo(0,-22,12,-25); c.quadraticCurveTo(20,-30,17,-39); c.quadraticCurveTo(9,-33,-1,-41); c.fillStyle='#FFFFFF'; c.fill(); circ(c,17,-40,2.4,'#E9A58A'); circ(c,12,-43,1.3,'#22150C'); hatSanta(c,7,-46,.55,-.35);
  c.beginPath(); c.moveTo(-42,-26); c.quadraticCurveTo(-34,-15,-16,-15); c.lineTo(18,-15); c.quadraticCurveTo(28,-16,30,-28); c.quadraticCurveTo(38,-4,18,2); c.lineTo(-26,2); c.quadraticCurveTo(-46,-2,-42,-26); c.fillStyle='#B81F2A'; c.fill(); curve(c,-40,-23,-32,-13,-14,-12,2.4,'#F2C24B'); line(c,[-14,-12,18,-12],2.4,'#F2C24B');
  line(c,[-20,2,-20,9],2.4,'#D9A441'); line(c,[12,2,12,9],2.4,'#D9A441'); c.beginPath(); c.moveTo(-38,9); c.lineTo(26,9); c.quadraticCurveTo(38,9,36,-1); c.lineWidth=3; c.strokeStyle='#F2C24B'; c.stroke(); c.restore();
  for(var i=0;i<4;i++) deer(78+i*44,-6-i*1.8+Math.sin(t*2.4+i*.8)*3,i*1.3,i===3); c.restore();
}
function gull(c,x,y,s,t){ var f=Math.sin(t*5)*9; c.save(); c.translate(x,y); c.scale(s,s); c.beginPath(); c.moveTo(-26,-f); c.quadraticCurveTo(-12,-12-f*.4,0,0); c.quadraticCurveTo(12,-12-f*.4,26,-f); c.quadraticCurveTo(12,-5-f*.3,0,6); c.quadraticCurveTo(-12,-5-f*.3,-26,-f); c.fillStyle='#FFFFFF'; c.fill(); oval(c,3,2,8,4,'#F3F6F8'); poly(c,[10,1,16,2.5,10,4],'#F39B2F'); c.restore(); }
function goose(c,x,y,s,t){ var f=Math.sin(t*6+x*.02)*8; c.save(); c.translate(x,y); c.scale(s,s); oval(c,0,0,12,4,'#5B4A42'); line(c,[9,-1,22,-4],3,'#3B302B'); circ(c,23,-4,2.6,'#3B302B'); poly(c,[-4,-1,5,-1,-5,-10-f],'#6E5B51'); c.restore(); }
function bird(c,x,y,s,t,col,dk,sit){ c.save(); c.translate(x,y); c.scale(s,s); poly(c,[-8,-2,-21,sit?4:-3,-8,4],dk); oval(c,0,0,10,7.5,col); circ(c,8,-6,6.4,col); poly(c,[5,-11,2,-18,11,-11.5],col); poly(c,[13,-7,20,-5,13,-2.6],'#F39B2F'); circ(c,10,-7,1.4,'#1B1B1B'); if(sit) oval(c,-3,0,7,4.6,dk,.2); else poly(c,[-4,-2,5,-2,-5,-8-Math.sin(t*20)*9],dk); c.restore(); }
function boat(c,o,t){ c.save(); c.rotate(Math.sin(t*1.4)*.04); poly(c,[-2,-8,-2,-46,-27,-10],'#FFFFFF'); poly(c,[2,-8,2,-42,20,-10],o.col||'#E8483C'); line(c,[0,-4,0,-49],2.2,'#7A5236'); c.beginPath(); c.moveTo(-28,-7); c.lineTo(27,-7); c.quadraticCurveTo(20,5,10,5); c.lineTo(-18,5); c.closePath(); c.fillStyle='#8C5A34'; c.fill(); box(c,-28,-8,55,3.5,1.5,'#FFFFFF'); c.restore(); }
function dolphin(c,t){ c.beginPath(); c.moveTo(-30,4); c.quadraticCurveTo(-8,-16,18,-7); c.quadraticCurveTo(28,-4,34,1); c.quadraticCurveTo(22,2,16,5); c.quadraticCurveTo(-6,10,-30,4); c.fillStyle='#4E7FA8'; c.fill(); poly(c,[-3,-10,-12,-22,8,-10],'#3F6C92'); poly(c,[-28,4,-43,-5,-39,3,-44,11],'#3F6C92'); oval(c,10,2,13,3.4,'#DCEAF3',.05); circ(c,21,-3,1.5,'#16202C'); }

/* ---------- still things ---------- */
/** k: 0 snowy pine, 1 decorated Christmas tree, 2 plain pine */
function tree(c,x,y,h,k,t){ c.save(); c.translate(x,y); var s=h/100; c.scale(s,s); box(c,-6,-14,12,15,2,'#6E4A33'); var G=k===1?['#1F6B45','#268053','#2F9562']:['#3D6B62','#477A6E','#53897B'];
  [[-12,38,38],[-36,31,34],[-60,23,34]].forEach(function(L,i){ c.beginPath(); c.moveTo(0,L[0]-L[2]); c.quadraticCurveTo(L[1]*.35,L[0]-8,L[1],L[0]); c.quadraticCurveTo(0,L[0]+9,-L[1],L[0]); c.quadraticCurveTo(-L[1]*.35,L[0]-8,0,L[0]-L[2]); c.fillStyle=G[i]; c.fill();
    if(k===0){ c.beginPath(); c.moveTo(0,L[0]-L[2]); c.quadraticCurveTo(L[1]*.3,L[0]-14,L[1]*.62,L[0]-9); c.quadraticCurveTo(L[1]*.28,L[0]-10,L[1]*.12,L[0]-4); c.quadraticCurveTo(-L[1]*.1,L[0]-13,-L[1]*.62,L[0]-9); c.quadraticCurveTo(-L[1]*.3,L[0]-14,0,L[0]-L[2]); c.fillStyle='#FFFFFF'; c.fill(); }
    if(k===1) curve(c,-L[1]*.72,L[0]-6,0,L[0]+3,L[1]*.62,L[0]-10,2.2,'#F2C24B'); });
  if(k===1) star(c,0,-97,9,'#FFD65A'); c.restore(); }
function star(c,x,y,r,f){ c.beginPath(); for(var i=0;i<10;i++){ var a=-Math.PI/2+i*TAU/10, q=i%2?r*.45:r; c.lineTo(x+Math.cos(a)*q,y+Math.sin(a)*q); } c.closePath(); c.fillStyle=f; c.fill(); }
var TREE_LIGHTS=[[-24,-17,0],[-9,-13,1],[8,-14,2],[23,-19,3],[-18,-40,2],[-2,-36,3],[14,-40,0],[-11,-62,1],[5,-60,2],[9,-70,3],[-3,-78,0]];
var BULB=['#FF4B4B','#FFD04A','#4ADE80','#5BB8FF'];
function house(c,x,y,s,night,snow){ c.save(); c.translate(x,y); c.scale(s,s); box(c,34,-98,14,30,1,'#9C4A3A'); box(c,-52,-56,104,57,2,'#C9694F'); for(var i=0;i<5;i++) box(c,-52,-48+i*11,104,1.6,0,'rgba(90,30,20,.16)'); poly(c,[-64,-54,0,-102,64,-54],'#7A3B33');
  if(snow){ c.beginPath(); c.moveTo(-68,-51); c.lineTo(0,-108); c.lineTo(68,-51); c.quadraticCurveTo(60,-47,54,-54); c.quadraticCurveTo(44,-50,38,-63); c.quadraticCurveTo(26,-62,20,-76); c.quadraticCurveTo(8,-74,0,-89); c.quadraticCurveTo(-8,-74,-20,-76); c.quadraticCurveTo(-26,-62,-38,-63); c.quadraticCurveTo(-44,-50,-54,-54); c.quadraticCurveTo(-60,-47,-68,-51); c.fillStyle='#FFFFFF'; c.fill(); box(c,32,-101,18,6,3,'#FFFFFF'); }
  var W=night?'#FFDF85':'#FFEDB8'; [[-38],[18]].forEach(function(q){ box(c,q[0]-2,-42,24,24,2,'#FFF6E6'); box(c,q[0],-40,20,20,1,W); line(c,[q[0]+10,-40,q[0]+10,-20],1.6,'#FFF6E6'); line(c,[q[0],-30,q[0]+20,-30],1.6,'#FFF6E6'); if(snow) box(c,q[0]-4,-19,28,5,2.5,'#FFFFFF'); });
  box(c,-9,-34,18,35,3,'#2E6B4A'); circ(c,5,-16,1.6,'#F2C24B'); if(snow==='xmas'){ c.beginPath(); c.arc(0,-24,5.4,0,TAU); c.lineWidth=3.2; c.strokeStyle='#58B07B'; c.stroke(); circ(c,0,-18.6,2,'#D3282F'); } c.restore(); }
function lamp(c,x,y,h,night,snow){ box(c,x-2,y-h,4,h,2,'#39414F'); box(c,x-6,y-4,12,5,2,'#39414F'); if(night){ var g=c.createRadialGradient(x,y-h-7,2,x,y-h-7,46); g.addColorStop(0,'rgba(255,222,130,.55)'); g.addColorStop(1,'rgba(255,222,130,0)'); circ(c,x,y-h-7,46,g); } box(c,x-6,y-h-14,12,15,2,night?'#FFE49A':'#F5F0DC'); poly(c,[x-9,y-h-13,x,y-h-22,x+9,y-h-13],'#39414F'); if(snow) oval(c,x,y-h-19,8,3.4,'#fff'); }
function hill(c,W,y0,amp,wl,ph,to,f){ c.beginPath(); c.moveTo(0,to); for(var x=0;x<=W+12;x+=12) c.lineTo(x,y0-Math.sin(x/wl+ph)*amp-Math.sin(x/wl*2.3+ph*2)*amp*.3); c.lineTo(W+12,to); c.closePath(); c.fillStyle=f; c.fill(); }
function leafTree(c,x,y,h,cols,seed,tr){ var r=seeded(seed), s=h/100; c.save(); c.translate(x,y); c.scale(s,s); c.beginPath(); c.moveTo(-7,1); c.quadraticCurveTo(-3,-24,-5,-44); c.lineTo(5,-44); c.quadraticCurveTo(3,-24,8,1); c.closePath(); c.fillStyle=tr||'#7A5236'; c.fill(); line(c,[0,-36,-18,-56],5,tr||'#7A5236'); line(c,[0,-40,17,-60],5,tr||'#7A5236');
  [[-22,-56,19],[22,-58,19],[0,-50,18],[-11,-76,20],[12,-78,19],[0,-64,21]].forEach(function(q,i){ circ(c,q[0],q[1],q[2],cols[i%cols.length]); }); for(var i=0;i<22;i++){ var a=r()*TAU, d=r()*29; circ(c,Math.cos(a)*d*1.15,-66+Math.sin(a)*d*.85,2.6,cols[Math.floor(r()*cols.length)]); } c.restore(); }
function pumpkin(c,x,y,s,face){ c.save(); c.translate(x,y); c.scale(s,s); box(c,-2.5,-29,6,10,2,'#5C7A35'); oval(c,-12,-11,11,12,'#D9691B'); oval(c,12,-11,11,12,'#D9691B'); oval(c,-5,-11,11,13,'#EE7F27'); oval(c,6,-11,11,13,'#EE7F27'); oval(c,0,-11,8,13.5,'#F79240'); c.restore(); }
function flower(c,x,y,h,col,k){ curve(c,x,y,x+2,y-h*.5,x,y-h,2.4,'#4F9148'); oval(c,x+4,y-h*.35,5.5,2.2,'#5DA354',-.6); if(k){ c.beginPath(); c.moveTo(x-6,y-h-6); c.quadraticCurveTo(x-6,y-h+5,x,y-h+5); c.quadraticCurveTo(x+6,y-h+5,x+6,y-h-6); c.lineTo(x+3,y-h-2); c.lineTo(x,y-h-8); c.lineTo(x-3,y-h-2); c.closePath(); c.fillStyle=col; c.fill(); } else { for(var i=0;i<6;i++) circ(c,x+Math.cos(i*TAU/6)*4.6,y-h+Math.sin(i*TAU/6)*4.6,3.4,col); circ(c,x,y-h,3,'#F6C02F'); } }
function palm(c,x,y,h,m){ c.save(); c.translate(x,y); c.scale(m*h/100,h/100); c.beginPath(); c.moveTo(-6,1); c.quadraticCurveTo(-6,-50,18,-84); c.lineTo(24,-80); c.quadraticCurveTo(4,-48,7,1); c.closePath(); c.fillStyle='#A8744A'; c.fill(); for(var i=1;i<7;i++) line(c,[-5+i*i*.35,-i*11,6+i*i*.35,-i*11-3],1.6,'rgba(80,45,20,.35)');
  [[-2.9,46,'#2F8A5B'],[-2.4,44,'#3BA06C'],[-.2,46,'#2F8A5B'],[-.75,44,'#3BA06C'],[-1.55,34,'#4CB57E'],[.45,34,'#3BA06C'],[2.65,34,'#3BA06C']].forEach(function(q){ c.save(); c.translate(21,-83); c.rotate(q[0]); c.beginPath(); c.moveTo(0,0); c.quadraticCurveTo(q[1]*.5,-17,q[1],q[0]<-1.5?-9:9); c.quadraticCurveTo(q[1]*.5,-3,0,0); c.fillStyle=q[2]; c.fill(); c.restore(); }); circ(c,18,-78,5,'#7A4A26'); circ(c,26,-77,5,'#8C5A34'); c.restore(); }
function cloud(c,x,y,s,f){ c.save(); c.translate(x,y); c.scale(s,s); c.beginPath(); c.arc(-24,0,14,Math.PI*.5,Math.PI*1.5); c.arc(-8,-12,18,Math.PI,Math.PI*1.8); c.arc(17,-9,15,Math.PI*1.25,Math.PI*1.95); c.arc(30,2,12,Math.PI*1.4,Math.PI*.5); c.closePath(); c.fillStyle=f; c.fill(); c.restore(); }

var SKY={ // top, middle, by the ground: day, then evening
  christmas:[['#8FB9DD','#C9DFF0','#F1F6FB'],['#0B1538','#1D2F63','#43548F']], winter:[['#9CC3E3','#D3E6F3','#F5F9FC'],['#0C1836','#1F3560','#4A6796']],
  spring:[['#8ED0EE','#CDEBF4','#F6F3E4'],['#1A2350','#3D4584','#8A6E9E']], summer:[['#4FB8E8','#9ADBF0','#E6F6F2'],['#141E4C','#3C3C80','#C0667E']], fall:[['#A9CFE0','#F4DDBB','#F8E6CC'],['#1E1B40','#4C3060','#A6564C']]};
var SCENES=['christmas','winter','spring','summer','fall'];
/** Which scene and light a day gets. Christmas is December 1 to 26. Evening starts earlier in the cold months. */
function sceneFor(d){ var m=d.getMonth(); return m===11&&d.getDate()<27?'christmas':m<2||m===11?'winter':m<5?'spring':m<8?'summer':'fall'; }
function eveningAt(d){ var m=d.getMonth(), h=d.getHours()+d.getMinutes()/60, up=[7,7,6.75,6.5,6,6,6,6.25,6.75,7,6.75,7][m], dn=[17.5,18,19,19.5,20,20.5,20.5,20,19.25,18.5,17.25,17.25][m]; return h<up||h>=dn; }
/** Fireworks: New Year's Eve and the 4th of July, in the evening. */
function fireworksOn(d){ var m=d.getMonth(), k=d.getDate(); return (m===11&&k===31)||(m===6&&k===4); }

function make(o){
  var S={scene:'winter',evening:false,still:false,fireworks:false,people:['#2B6CB0','#C2418A'],pets:[],strip:120};
  var W=0,H=0,DPR=1,q=1.5,fps=30, t=0,last=0,raf=0,on=false, back=cv('ks-back'),air=cv('ks-air'),caps=cv('ks-caps'),front=cv('ks-front'), FH=260, bits=[],folk=[],guests=[],toss=[],puffs=[],wait={},cards=[],today=null,orb=0,capAt=0,slow=0,frames=0,spent=0, drops=[], bows=0, gust=0, boom=[], sky=null, reduced=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  function cv(n){ var e=document.createElement('canvas'); e.className='ks '+n; e.setAttribute('aria-hidden','true'); return e; }
  function size(e,w,h,d){ e.width=Math.round(w*d); e.height=Math.round(h*d); e.style.width=w+'px'; e.style.height=h+'px'; var c=e.getContext('2d'); c.setTransform(d,0,0,d,0,0); return c; }
  var cb,ca,cc,cf;
  function gy(){ return H-Math.round(S.strip*.2); }
  function U(){ return S.strip/124; }
  function room(){ return o&&o.size?o.size():[window.innerWidth,window.innerHeight]; }
  function resize(){ W=room()[0]; H=room()[1]; DPR=Math.min(2,window.devicePixelRatio||1); FH=Math.min(H,Math.round(S.strip+150)); cb=size(back,W,H,DPR); ca=size(air,W,H,Math.min(q,DPR)); cc=size(caps,W,H,DPR); cf=size(front,W,FH,Math.min(q+.5,DPR)); }

  /* the still picture */
  function paintBack(){
    var c=cb, k=S.scene, n=S.evening, P=SKY[k][n?1:0], g=c.createLinearGradient(0,0,0,H), r=seeded(77), G=gy(), u=U(), i;
    g.addColorStop(0,P[0]); g.addColorStop(.55,P[1]); g.addColorStop(1,P[2]); c.fillStyle=g; c.fillRect(0,0,W,H);
    if(n) for(i=0;i<110;i++) circ(c,r()*W,r()*H*.75,.5+r()*1.2,'rgba(255,255,255,'+(.3+r()*.6)+')');
    var mx=orb||W*.43, my=Math.max(44,H*.062);
    if(n){ var m=c.createRadialGradient(mx,my,10,mx,my,110); m.addColorStop(0,'rgba(255,244,205,.38)'); m.addColorStop(1,'rgba(255,244,205,0)'); circ(c,mx,my,110,m); circ(c,mx,my,25,'#FFF3CF'); circ(c,mx-8,my-5,4.5,'rgba(200,180,130,.3)'); circ(c,mx+7,my+7,6,'rgba(200,180,130,.26)'); circ(c,mx+9,my-9,3,'rgba(200,180,130,.26)'); }
    else if(k!=='christmas'&&k!=='winter'){ m=c.createRadialGradient(mx,my,12,mx,my,150); m.addColorStop(0,'rgba(255,240,180,.85)'); m.addColorStop(1,'rgba(255,240,180,0)'); circ(c,mx,my,150,m); circ(c,mx,my,27,'#FFD95A'); }
    var y=G-Math.round(58*u);
    if(k==='christmas'||k==='winter'){
      hill(c,W,y-48*u,26*u,190,1,H,n?'#5B70A8':'#D2E2F0'); for(i=0;i<16;i++) tree(c,(i+.2+r()*.6)*W/16,y-26*u+r()*14,(44+r()*30)*u,0);
      hill(c,W,y-8*u,13*u,150,2.4,H,n?'#8FA4D2':'#E6EFF8'); 
      if(k==='winter'){ oval(c,W*.52,G-14*u,W*.17,13*u,n?'#7FA6D6':'#B7D9EE'); oval(c,W*.5,G-17*u,W*.11,5*u,'rgba(255,255,255,.4)'); }
      tree(c,W*.045,G-24*u,96*u,0); tree(c,W*.955,G-24*u,104*u,0); tree(c,W*.9,G-20*u,74*u,0);
      house(c,W*.155,G-19*u,.92*u,n,k==='christmas'?'xmas':'snow'); lamp(c,W*.255,G-16*u,56*u,n,true);
      if(k==='christmas'){ var X=W*.8; tree(c,X,G-15*u,112*u,1); gift(c,X-29*u,G-9*u,.85*u,0,'#D3282F','#FFE29A'); gift(c,X+27*u,G-9*u,.95*u,0,'#2B6CB0','#FFFFFF'); gift(c,X-9*u,G-6*u,.7*u,0,'#7B4DB5','#FFE29A'); } else lamp(c,W*.76,G-16*u,56*u,n,true);
      g=c.createLinearGradient(0,G-24*u,0,H); g.addColorStop(0,n?'#C3D2F0':'#FFFFFF'); g.addColorStop(1,n?'#93A8D6':'#DCE9F5'); hill(c,W,G-9*u,4*u,120,.7,H,g);
    } else if(k==='spring'){
      hill(c,W,y-44*u,28*u,210,.4,H,n?'#4A5C7E':'#BFE0B0'); hill(c,W,y-8*u,16*u,160,2,H,n?'#4C7564':'#9FD08C');
      leafTree(c,W*.06,G-15*u,122*u,['#F6B7CB','#FAD0DD','#F19DB8'],5); leafTree(c,W*.93,G-15*u,116*u,['#FAD0DD','#F6B7CB','#FFE4EC'],9); leafTree(c,W*.71,G-22*u,82*u,['#8CC97A','#A5D88F','#78B868'],3); house(c,W*.2,G-20*u,.85*u,n,false);
      for(i=0;i<9;i++) box(c,W*.29+i*15*u,G-36*u,7*u,24*u,2,'#FFFFFF'); box(c,W*.285,G-31*u,136*u,4*u,1,'#FFFFFF'); box(c,W*.285,G-21*u,136*u,4*u,1,'#FFFFFF');
      hill(c,W,G-11*u,4*u,130,1.2,H,n?'#4E8A5A':'#7CC06A'); for(i=0;i<46;i++){ var fx=r()*W; flower(c,fx,G+(2+r()*13)*u,(8+r()*11)*u,pick2(r,['#F2708F','#F6C02F','#FFFFFF','#B07BD6','#EF5B5B']),r()<.5); }
    } else if(k==='summer'){
      var s=G-78*u, e=G-26*u; g=c.createLinearGradient(0,s,0,e); g.addColorStop(0,n?'#2E3F7E':'#2C93C4'); g.addColorStop(1,n?'#6C6AA6':'#7FD6DB'); c.fillStyle=g; c.fillRect(0,s,W,e-s+8); if(n) oval(c,mx,s+22*u,46*u,4*u,'rgba(255,240,200,.4)'); hill(c,W*.34,s-2,9*u,60,1.5,s+1,n?'#33466E':'#6FAE8C');
      sky=[s,e]; hill(c,W,e,3*u,90,.6,H,n?'#C9A98C':'#F6DDA6'); hill(c,W,e+15*u,3*u,140,2,H,n?'#B99A80':'#F0D094');
      palm(c,W*.05,G-6*u,128*u,1); palm(c,W*.955,G-6*u,118*u,-1); 
      c.save(); c.translate(W*.17,G-3*u); c.scale(u,u); line(c,[0,0,9,-66],3.4,'#F7F2E8'); c.translate(9,-64); c.rotate(.13); for(i=0;i<6;i++){ c.beginPath(); c.moveTo(0,-14); c.quadraticCurveTo(-42+i*14,-12,-45+i*15,9); c.quadraticCurveTo(-37.5+i*15,4,-30+i*15,9); c.quadraticCurveTo(-28+i*14,-12,0,-14); c.fillStyle=i%2?'#FFFFFF':'#E8483C'; c.fill(); } c.restore(); box(c,W*.185,G-5*u,58*u,8*u,3,n?'#3C8C9E':'#36A5B8'); box(c,W*.185,G-5*u,12*u,8*u,3,'#FFFFFF');
      c.save(); c.translate(W*.78,G+2*u); c.scale(u,u); [[-22,20],[0,28],[22,20]].forEach(function(w){ box(c,w[0]-9,-w[1],18,w[1],1,n?'#CBA77E':'#E3BC78'); for(var j=-1;j<2;j++) box(c,w[0]+j*7-2.4,-w[1]-5,5,6,.5,n?'#CBA77E':'#E3BC78'); }); box(c,-4,-14,8,14,4,'#B98C50'); line(c,[0,-32,0,-48],1.8,'#8C5A34'); poly(c,[0,-48,14,-43.5,0,-39],'#E8483C'); c.restore();
      for(i=0;i<14;i++) oval(c,r()*W,G+(4+r()*14)*u,3*u,2*u,pick2(r,['#FFFFFF','#F3B8A6','#D9A36A']));
    } else {
      hill(c,W,y-44*u,28*u,200,2,H,n?'#5A3F5E':'#EAC07F'); for(i=0;i<15;i++) leafTree(c,(i+.2+r()*.6)*W/15,y-22*u+r()*12,(46+r()*24)*u,pick2(r,[['#E0852B','#EC9C42'],['#C2461F','#D65F33'],['#F2B53C','#F6C661']]),i+3);
      hill(c,W,y-6*u,14*u,150,.9,H,n?'#7A5545':'#D9A55A'); leafTree(c,W*.055,G-14*u,124*u,['#E0852B','#D65F33','#F2B53C'],5,'#6B4630'); leafTree(c,W*.94,G-14*u,120*u,['#C2461F','#E0852B','#D65F33'],8,'#6B4630'); house(c,W*.18,G-19*u,.88*u,n,false);
      hill(c,W,G-10*u,4*u,120,2,H,n?'#8A6242':'#C98F45'); pumpkin(c,W*.77,G+1*u,1.15*u); pumpkin(c,W*.815,G+4*u,.8*u); pumpkin(c,W*.27,G,.9*u); for(i=0;i<70;i++) leaf(c,r()*W,G+(r()*17-4)*u,(4+r()*4)*u,r()*6,pick2(r,['#C2461F','#E0852B','#F2B53C','#9C3D1B']));
    }
  }
  function pick2(r,a){ return a[Math.floor(r()*a.length)]; }

  /* snow on top of the cards, and lights around today at Christmas */
  function paintCaps(){
    cc.clearRect(0,0,W,H); var snow=S.scene==='christmas'||S.scene==='winter'; if(!snow) return;
    cards.forEach(function(b,i){ var r=seeded(31+i*17), x=b.x+9, e=b.x+b.w-9, y=b.y+2, h=7+r()*3; cc.beginPath(); cc.moveTo(x-7,y+3); cc.quadraticCurveTo(x-6,y-h*.8,x+12,y-h*.8); var px=x+12; while(px<e-34){ var w=22+r()*30; cc.quadraticCurveTo(px+w/2,y-h-r()*5,Math.min(px+w,e-12),y-h*.8); px+=w; } cc.quadraticCurveTo(e+5,y-h*.8,e+7,y+3);
      var dx=e+7; while(dx>x+8){ var s=9+r()*17, d=r()*5; cc.quadraticCurveTo(dx-s/2,y+3+d+1,Math.max(dx-s,x-7),y+2); dx-=s; } cc.closePath(); var g=cc.createLinearGradient(0,y-12,0,y+8); g.addColorStop(0,'#FFFFFF'); g.addColorStop(1,S.evening?'#C6D5F0':'#DCE8F4'); cc.fillStyle=g; cc.shadowColor='rgba(40,70,110,.22)'; cc.shadowBlur=3*DPR; cc.shadowOffsetY=1.5*DPR; cc.fill(); cc.shadowColor='transparent'; });
    if(S.scene==='christmas'&&today) bulbs();
  }
  function bulbs(){ var b=today, r=14, x0=b.x+1.5,y0=b.y+1.5,x1=b.x+b.w-1.5,y1=b.y+b.h-1.5, i=0, pts=[], s=19, y,x; for(y=y0+22;y<y1-r;y+=s) pts.push([x1,y]); for(x=x1-r-3;x>x0+r-4;x-=s) pts.push([x,y1]); for(y=y1-r-4;y>y0+16;y-=s) pts.push([x0,y]);
    pts.forEach(function(p){ var k=i++%4, lit=S.still||(Math.floor(t*1.4)+i)%4!==0; if(lit){ circ(cc,p[0],p[1],7.5,['rgba(255,75,75,.25)','rgba(255,208,74,.3)','rgba(74,222,128,.25)','rgba(91,184,255,.28)'][k]); } circ(cc,p[0],p[1],4.1,lit?BULB[k]:mix(BULB[k],'#33405A',.5)); if(lit) circ(cc,p[0]-1.2,p[1]-1.3,1.2,'rgba(255,255,255,.85)'); }); }
  function twinkleBulbs(){ if(!today) return; var b=today; cc.save(); cc.beginPath(); cc.rect(b.x-10,b.y+13,b.w+20,b.h+2); cc.clip(); cc.clearRect(b.x-10,b.y+13,b.w+20,b.h+2); bulbs(); cc.restore(); }

  /* what falls or floats */
  function seedBits(){ bits=[]; var k=S.scene, n=k==='christmas'||k==='winter'?Math.round(W*H/7600):k==='spring'?34:k==='fall'?38:S.evening?26:0, i; for(i=0;i<Math.min(n,150);i++) bits.push(bit(R()*H)); }
  function bit(y){ var k=S.scene; if(k==='christmas'||k==='winter'){ var z=R(); return {x:R()*W,y:y,z:z,r:1.1+z*2.7,v:20+z*42,s:R()*6,c:z>.86}; }
    if(k==='spring') return {x:R()*W,y:y,r:3+R()*3,v:18+R()*20,s:R()*6,a:R()*6,col:pick(['#F6B7CB','#FAD0DD','#FFFFFF'])}; if(k==='fall') return {x:R()*W,y:y,r:5+R()*5,v:26+R()*28,s:R()*6,a:R()*6,col:pick(['#C2461F','#E0852B','#F2B53C','#B5532A'])}; return {x:R()*W,y:H*.35+R()*H*.6,r:2.2,v:0,s:R()*6}; }
  function drawBits(c,dt){ var k=S.scene, i,b; gust+=(-gust)*dt*.35; 
    for(i=0;i<bits.length;i++){ b=bits[i];
      if(k==='christmas'||k==='winter'){ b.y+=b.v*dt; b.x+=(Math.sin(t*.7+b.s)*9+gust*(60+b.z*150))*dt; if(b.c) flake(c,b.x,b.y,b.r*2.5,t*.4+b.s,'rgba(255,255,255,.95)'); else circ(c,b.x,b.y,b.r,'rgba(255,255,255,'+(.55+b.z*.4)+')'); }
      else if(k==='summer'){ var gl=Math.max(0,Math.sin(t*1.5+b.s*4)); b.x+=Math.sin(t*.5+b.s)*12*dt; b.y+=Math.cos(t*.6+b.s*2)*9*dt; circ(c,b.x,b.y,8,'rgba(255,236,130,'+gl*.25+')'); circ(c,b.x,b.y,2.2,'rgba(255,243,170,'+gl+')'); }
      else { b.y+=b.v*dt; b.x+=(Math.sin(t*1.1+b.s)*26+gust*150)*dt; b.a+=dt*1.1; if(k==='fall') leaf(c,b.x,b.y,b.r,b.a+Math.sin(t*2+b.s),b.col); else oval(c,b.x,b.y,b.r,b.r*.6*(.5+.5*Math.abs(Math.sin(t*1.6+b.s))),b.col,b.a); }
      if(b.y>H+12) bits[i]=bit(-12); if(b.x>W+20) b.x=-15; if(b.x<-20) b.x=W+15; } }

  /* the ones who live on the strip */
  var DRAW={snowman:snowman,bunny:bunny,crab:crab,squirrel:squirrel,dog:dog,cat:cat,ginger:ginger,penguin:penguin,duck:duck,hedgehog:hedgehog,turkey:turkey,train:train};
  var LIVES={christmas:'snowman',winter:'snowman',spring:'bunny',summer:'crab',fall:'squirrel'}, THROWS={snowman:'snow',squirrel:'acorn',crab:'ball'}, SPEED={snowman:135,bunny:120,crab:95,squirrel:165};
  function settle(){ var k=S.scene, P=S.people.length?S.people:['#2B6CB0']; folk=[]; guests=[]; toss=[]; puffs=[]; drops=[]; boom=[]; bows=0;
    P.concat(P.length<2?['#2F8F6B']:[]).slice(0,3).forEach(function(col,i,a){ folk.push({kind:LIVES[k],x:W*(a.length===2?[.38,.62][i]:.32+.18*i),dir:i?-1:1,col:col,dk:mix(col,'#101830',.22),seed:i*1.7+.4,p:0,st:'idle',left:1+i*1.3,hat:k==='christmas'?(i%2?'top':'santa'):'wool',coat:i%2?'#C9A27E':'#F4EDE4',dy:i%2?5:0,arm:0}); });
    wait={guest:3.5,sky:k==='christmas'?5:6,gust:12,shower:55}; }
  function other(f){ var o=folk.filter(function(x){ return x!==f; }); return o.length?pick(o):null; }
  function to(f,st,sec){ f.st=st; f.left=sec; f.at=0; f.go=st==='run'; f.arm=0; f.hold=false; f.lift=0; f.dizzy=false; }
  function think(f){ var r=R(), o=other(f), th=THROWS[f.kind];
    if(th&&o&&r<.4&&o.st!=='hit'&&Math.abs(o.x-f.x)>130){ f.dir=o.x>f.x?1:-1; f.mark=o; to(f,'throw',1.1); return; }
    if(r<.78){ f.tx=rnd(W*.24,W*.76); if(o&&Math.abs(f.tx-o.x)<95) f.tx=clamp(f.tx+(f.tx>o.x?110:-110),W*.12,W*.88); f.dir=f.tx>f.x?1:-1; to(f,'run',20); return; }
    if(r<.9) to(f,'wave',2.2); else to(f,'jump',1.2); }
  function step(f,dt){ f.at=(f.at||0)+dt; f.left-=dt; var u=U();
    if(f.st==='run'){ var v=SPEED[f.kind]*u*(f.fast?1.5:1); f.x+=f.dir*v*dt; f.p+=dt*(f.kind==='bunny'?6.4:f.kind==='squirrel'?9:f.kind==='crab'?15:11)*(f.fast?1.3:1); if((f.tx-f.x)*f.dir<=0){ f.fast=false; to(f,'idle',rnd(1.2,3.6)); } if((f.kind==='snowman')&&R()<dt*9) puffs.push({x:f.x-f.dir*16*u,y:gy()+f.dy,vx:-f.dir*20,vy:-22,r:2+R()*3,l:.5,m:.5,c:'#FFFFFF'}); }
    else if(f.st==='wave'){ f.arm=1.1+Math.sin(f.at*11)*.42; f.nod=Math.sin(f.at*5.5)*.07; f.lift=f.kind==='bunny'?Math.abs(Math.sin(f.at*6))*13:0; }
    else if(f.st==='jump'||f.st==='cheer'){ f.lift=Math.abs(Math.sin(f.at*Math.PI/.6))*(f.st==='cheer'?34:26); f.arm=1.5; }
    else if(f.st==='throw'){ var a=f.at; f.hold=a<.72; f.arm=a<.6?ease(a/.6)*2.5:a<.78?2.5-(a-.6)/.18*2.6+.1:.1; f.lean=a<.6?-.1:.1; if(!f.fired&&a>=.72){ f.fired=true; var m=f.mark, sx=f.x+f.dir*24*u, sy=gy()-66*u*(f.kind==='snowman'?1:.55), T=clamp(Math.abs(m.x-f.x)/430,.55,1.15), ty=gy()-(m.kind==='snowman'?82:36)*u; toss.push({k:THROWS[f.kind],x:sx,y:sy,vx:(m.x-sx)/T,vy:(ty-sy)/T-.5*620*T,g:620,l:T,m:m,from:f,a:0}); } }
    else if(f.st==='hit'){ f.lean=-f.dir*0-.16*Math.sin(clamp(f.at/.3,0,1)*Math.PI); f.dizzy=f.at<1.3; f.nod=Math.sin(f.at*16)*.16*clamp(1.2-f.at,0,1); f.noHat=f.kind==='snowman'&&f.at<1.05; }
    else { f.nod=Math.sin(t*.9+f.seed)*.05; f.lean=0; }
    if(f.left<=0&&f.st!=='run'){ var was=f.st; f.fired=false; f.noHat=false; f.nod=0; f.lean=0; if(was==='hit'&&f.by&&R()<.6&&f.by.st!=='hit'){ f.dir=f.by.x>f.x?1:-1; f.mark=f.by; to(f,'throw',1.1); f.by=null; } else if(was==='idle') think(f); else to(f,'idle',rnd(.8,2.6)); } }
  function splat(x,y,k){ var C=k==='snow'?['#FFFFFF','#E3EDF8']:k==='acorn'?['#D79A4B','#7A4A26']:['#F6DDA6','#FFFFFF']; for(var i=0;i<(k==='snow'?20:9);i++) puffs.push({x:x,y:y,vx:rnd(-130,130),vy:rnd(-170,40),r:2+R()*4,l:.7,m:.7,c:pick(C),g:420}); }
  function drawToss(c,dt){ for(var i=toss.length-1;i>=0;i--){ var b=toss[i], u=U(); b.x+=b.vx*dt; b.vy+=b.g*dt; b.y+=b.vy*dt; b.a+=dt*7; b.l-=dt; if(b.k==='snow') ball(c,b.x,b.y,7.5*u,'#FFFFFF','#BFD3E9'); else if(b.k==='acorn') acorn(c,b.x,b.y,1.1*u,b.a); else beachball(c,b.x,b.y,15*u,b.a);
      if(b.l<=0){ toss.splice(i,1); var near=Math.abs(b.m.x-b.x)<42*u; if(b.k==='ball'){ if(near&&b.n!==5){ to(b.m,'jump',.6); var m=b.from,T=.95; toss.push({k:'ball',x:b.x,y:gy()-36*u,vx:(m.x-b.x)/T,vy:-.5*620*T,g:620,l:T,m:m,from:b.m,a:b.a,n:(b.n||0)+1}); } else guests.push({kind:'roll',x:b.x,y:b.y,vx:b.vx*.5,vy:-150,a:b.a,dir:1,dy:3,p:0}); }
        else { splat(b.x,b.y,b.k); if(near&&b.m.st!=='throw'){ b.m.by=b.from; to(b.m,'hit',1.7); if(b.m.kind==='snowman') guests.push({kind:'hat',f:b.m,x:b.m.x,y:0,l:1.05,m:1.05,dir:b.m.dir,dy:0,p:0}); } } } } }

  /* visitors, one at a time: they come in one side and leave by the other */
  function invite(){ var k=S.scene, L={christmas:['ginger','train','ginger2'],winter:['penguins','penguins','bird'],spring:['ducks','butterfly','ducks'],summer:['ball','dolphin'],fall:['hedgehog','turkey','geese']}[k].concat(S.pets.length?['pet','pet']:[]), g=pick(L); if(g===wait.was) g=pick(L); wait.was=g; send(g); }
  function send(g){ var d=R()<.5?1:-1, x=d>0?-90:W+90, u=U(); function add(o){ o.dir=o.dir||d; o.x=o.x===undefined?x:o.x; o.p=R()*3; o.go=true; o.dy=o.dy===undefined?8:o.dy; o.seed=R()*5; guests.push(o); }
    if(g==='ginger'||g==='ginger2'){ add({kind:'ginger',v:190,f:15}); var c=folk[0]; if(g==='ginger2'&&c&&c.st!=='hit'){ c.x=clamp(c.x,60,W-60); c.dir=d; c.tx=d>0?W*.84:W*.16; if((c.tx-c.x)*d>60){ c.fast=true; to(c,'run',20); } } }
    else if(g==='train') add({kind:'train',v:105,f:9,dy:15,x:d>0?-70:W+70,long:270,night:S.evening});
    else if(g==='penguins') [0,1,2].forEach(function(i){ add({kind:'penguin',v:i===2?150:150,f:12,x:x-d*i*74*u,col:pick(S.people.concat(['#D3282F'])),slide:i!==1||R()<.5,dy:4+i*4}); });
    else if(g==='ducks') [0,1,2,3].forEach(function(i){ add({kind:'duck',v:52,f:9,small:i>0,x:x-d*(i?26+i*27:0)*u,dy:9}); });
    else if(g==='pet'){ var p=pick(S.pets); add({kind:p.cat?'cat':'dog',v:p.cat?135:215,f:p.cat?10:13,coat:p.coat,hat:S.scene==='christmas'?'santa':S.scene==='winter'&&!p.cat?'wool':'',col:p.col||'#D3282F',dy:10}); if(S.scene==='summer'&&!p.cat) guests.push({kind:'roll',x:x+d*85,y:gy()-40,vx:d*225,vy:-120,a:0,dir:1,dy:6,p:0}); }
    else if(g==='ball') guests.push({kind:'roll',x:x,y:gy()-90,vx:d*170,vy:-60,a:0,dir:1,dy:3,p:0});
    else if(g==='hedgehog') add({kind:'hedgehog',v:44,f:8}); else if(g==='turkey') add({kind:'turkey',v:58,f:7,dy:4});
    else fly(g,d); }
  var birds=[];
  function fly(g,d){ if(g==='sleigh') birds.push({k:'sleigh',x:d>0?-260:W+260,y:rnd(74,98),d:d,v:125,gift:rnd(.3,.7)}); else if(g==='bird') birds.push({k:'bird',x:d>0?-30:W+30,y:rnd(50,95),d:d,v:120}); else if(g==='geese') birds.push({k:'geese',x:d>0?-40:W+40,y:rnd(46,70),d:d,v:70}); else if(g==='gull') birds.push({k:'gull',x:d>0?-40:W+40,y:rnd(40,90),d:d,v:75}); else if(g==='butterfly') birds.push({k:'fly',x:d>0?-20:W+20,y:gy()-S.strip*.62,d:d,v:46,col:pick(['#F08A24','#7B6BD6','#E85D8B','#2C8FD1'])}); else if(g==='boat') birds.push({k:'boat',x:d>0?-40:W+40,d:d,v:20,col:pick(S.people)}); else if(g==='dolphin') birds.push({k:'dolphin',x:rnd(W*.3,W*.7),d:d,l:1.5}); }
  function drawBirds(c,dt,low){ for(var i=birds.length-1;i>=0;i--){ var b=birds[i], u=U(), wet=b.k==='boat'||b.k==='dolphin'||b.k==='fly'; if(wet!==low) continue;
      if(b.v) b.x+=b.d*b.v*dt; c.save();
      if(b.k==='sleigh'){ var y=b.y+Math.sin(b.x/150)*9; c.translate(b.x,y); c.scale(b.d*.92,.92); sleigh(c,b,t); c.restore(); c.save(); if(!S.still&&R()<dt*30) puffs.push({x:b.x-b.d*42,y:y+rnd(-10,6),vx:-b.d*14,vy:12,r:1.4+R()*1.9,l:1.6,m:1.6,c:pick(['#FFE08A','#FFFFFF']),air:1});
        if(b.gift!==null&&(b.d>0?b.x>W*b.gift:b.x<W*(1-b.gift))){ b.gift=null; drops.push({x:b.x,y:y+10,s:R()*6,col:pick(['#D3282F','#2B6CB0','#2E8B57','#7B4DB5'])}); } }
      else if(b.k==='bird'){ c.translate(b.x,b.y+Math.sin(b.x/60)*12); c.scale(b.d,1); bird(c,0,0,1.3,t,'#D3282F','#A81C25'); }
      else if(b.k==='geese'){ for(var j=0;j<7;j++){ var r=Math.ceil(j/2), m=j%2?1:-1; c.save(); c.translate(b.x-b.d*r*34,b.y+m*r*15); c.scale(b.d,1); goose(c,0,0,.85,t+j*.3); c.restore(); } }
      else if(b.k==='gull'){ c.translate(b.x,b.y+Math.sin(b.x/90)*12); c.scale(b.d,1); gull(c,0,0,1,t); }
      else if(b.k==='fly') { butterfly(c,b.x,b.y+Math.sin(t*2.2)*18+Math.sin(t*5)*6,1.15*u,t,b.col); }
      else if(b.k==='boat'){ c.translate(b.x,H-(H-gy())-52*u+Math.sin(t*1.7)*2); c.scale(b.d*.95*u,.95*u); boat(c,b,t); }
      else if(b.k==='dolphin'){ b.l-=dt; var k=1-b.l/1.5; c.beginPath(); c.rect(0,0,W,gy()-38*u); c.clip(); c.translate(b.x+b.d*(k-.5)*150*u,gy()-26*u-Math.sin(k*Math.PI)*64*u); c.scale(b.d*u,u); c.rotate((k-.5)*1.9); dolphin(c,t); if(b.l<=0) birds.splice(i,1); }
      c.restore(); if(b.v&&(b.d>0?b.x>W+320:b.x<-320)) birds.splice(i,1); } }
  function drawGuest(c,g,dt){ var u=U(), G=gy();
    if(g.kind==='roll'){ g.vy+=560*dt; g.x+=g.vx*dt; g.y+=g.vy*dt; g.a+=g.vx/15*dt/u; if(g.y>G-11*u){ g.y=G-11*u; g.vy=-Math.abs(g.vy)*.78; if(g.vy>-70) g.vy=-70; g.vx*=.985; if(Math.abs(g.vx)<45) g.vx=g.vx<0?-45:45; } c.save(); c.translate(g.x,G+3); shadow(c,14*u,G-g.y); c.restore(); beachball(c,g.x,g.y,15*u,g.a); return g.x<-60||g.x>W+60; }
    if(g.kind==='hat'){ g.l-=dt; var k=1-g.l/g.m; c.save(); c.translate(g.f.x,G+g.f.dy); c.scale(u,u); c.translate(-g.f.dir*Math.sin(k*Math.PI)*14,-108-Math.sin(k*Math.PI)*52); c.scale(g.f.dir,1); c.rotate(k*TAU); if(g.f.hat==='santa') hatSanta(c,0,0,.82); else if(g.f.hat==='top') hatTop(c,0,0,.85,0,g.f.col); else hatWool(c,0,0,.92,0,g.f.col); c.restore(); return g.l<=0; }
    if(g.kind==='gift'){ g.l-=dt; c.globalAlpha=clamp(g.l/1.5,0,1); gift(c,g.x,G+g.dy,.95*u,0,g.col,'#FFE29A'); c.globalAlpha=1; return g.l<=0; }
    g.x+=g.dir*g.v*u*dt; g.p+=dt*g.f; c.save(); c.translate(g.x,G+g.dy*u); c.scale(g.dir*u*(g.kind==='train'?.92:1),u*(g.kind==='train'?.92:1)); (DRAW[g.kind])(c,g,t); c.restore();
    if(g.kind==='train'&&R()<dt*9) puffs.push({x:g.x+g.dir*28*u,y:G+g.dy*u-58*u,vx:-g.dir*16,vy:-30,r:5,l:1.5,m:1.5,c:S.evening?'#C9D3EC':'#FFFFFF',grow:9}); if(g.slide&&R()<dt*14) puffs.push({x:g.x-g.dir*26*u,y:G+g.dy*u-2,vx:-g.dir*30,vy:-35,r:2,l:.5,m:.5,c:'#FFFFFF',g:90});
    var off=140+(g.long||0); return g.dir>0?g.x>W+off:g.x<-off; }
  function drawPuffs(c,dt,up){ for(var i=puffs.length-1;i>=0;i--){ var p=puffs[i]; if(!!p.air!==up) continue; p.l-=dt; if(p.l<=0){ puffs.splice(i,1); continue; } p.vy+=(p.g||0)*dt; p.x+=p.vx*dt; p.y+=p.vy*dt; if(p.grow) p.r+=p.grow*dt; c.globalAlpha=clamp(p.l/p.m,0,1)*(p.grow?.75:1); if(p.star) star(c,p.x,p.y,p.r*2.2,p.c); else circ(c,p.x,p.y,p.r,p.c); } c.globalAlpha=1; }

  function lightsAndSmoke(c,dt){ var u=U(), G=gy(), k=S.scene, i;
    if(k==='christmas'){ var X=W*.8, Y=G-15*u, s=1.12*u; TREE_LIGHTS.forEach(function(L,n){ var a=S.still?1:.35+.65*Math.max(0,Math.sin(t*2.1+n*1.9)); circ(c,X+L[0]*s,Y+L[1]*s,6.5*u,mixA(BULB[L[2]],a*.3)); circ(c,X+L[0]*s,Y+L[1]*s,2.9*u,mixA(BULB[L[2]],.35+a*.65)); }); var g=.25+.2*Math.sin(t*2); circ(c,X,Y-97*s,17*u,'rgba(255,220,110,'+g+')'); star(c,X,Y-97*s,9*s,'#FFE07A');
      var hx=W*.155, hy=G-19*u, z=.92*u; for(i=0;i<9;i++){ var q=i/8, bx=q<.5?-62+q*2*62:(q-.5)*2*62, by=q<.5?-53-q*2*46:-99+(q-.5)*2*46; circ(c,hx+bx*z,hy+(by+7)*z,3*u,mixA(BULB[i%4],S.still||(Math.floor(t*1.6)+i)%3?1:.35)); } }
    if(k!=='summer'&&!S.still&&k!=='spring'&&R()<dt*1.6) puffs.push({x:W*(k==='fall'?.18:.155)+41*.9*u,y:G-19*u-94*.9*u,vx:7,vy:-15,r:4*u,l:3.4,m:3.4,c:S.evening?'#8F9BC0':'#FFFFFF',grow:4,air:1}); }
  function mixA(h,a){ var n=parseInt(h.slice(1),16); return 'rgba('+(n>>16&255)+','+(n>>8&255)+','+(n&255)+','+a+')'; }
  function waves(c){ if(S.scene!=='summer'||!sky) return; var u=U(); for(var i=0;i<4;i++){ var y=sky[0]+(9+i*11)*u; c.beginPath(); for(var x=-20;x<=W+20;x+=20) c.lineTo(x,y+Math.sin(x/38+t*(.9+i*.2)+i*2)*2.2*u); c.lineWidth=1.8; c.strokeStyle='rgba(255,255,255,'+(.22+i*.07)+')'; c.stroke(); } var f=sky[1]+Math.sin(t*.8)*4*u; c.beginPath(); c.moveTo(-10,f-7*u); for(x=-10;x<=W+20;x+=20) c.lineTo(x,f+Math.sin(x/46+t*.7)*3*u); c.lineTo(W+20,f-7*u); c.closePath(); c.fillStyle='rgba(255,255,255,.75)'; c.fill(); }
  var clouds=[{x:.12,y:.07,s:1.1,v:5},{x:.55,y:.035,s:.8,v:7},{x:.86,y:.085,s:1.25,v:4}];
  function drawClouds(c,dt){ var f=S.evening?'rgba(190,200,235,.16)':'rgba(255,255,255,.72)'; clouds.forEach(function(q){ q.x+=q.v*dt/W; if(q.x>1.12) q.x=-.12; cloud(c,q.x*W,H*q.y+16,q.s*1.25,f); }); }
  function shower(c,dt){ if(bows<=0) return; bows-=dt; var a=bows>7?clamp((15-bows)/2,0,1):0, r=bows<9?clamp((9-bows)/2,0,1)*clamp(bows/2,0,1):0, i; if(r){ c.save(); c.beginPath(); c.rect(0,0,W,gy()-88*U()); c.clip(); ['#EF5B5B','#F39B2F','#F6D54A','#58B368','#3E9BDB','#7B6BD6'].forEach(function(k,j){ c.beginPath(); c.arc(W*.5,H*.98,H*.93-j*8,Math.PI,TAU); c.lineWidth=8.5; c.strokeStyle=mixA(k,r*.5); c.stroke(); }); c.restore(); }
    if(a){ c.beginPath(); for(i=0;i<70;i++){ var x=(i*137.5+t*60)%W, y=(i*211+t*620)%H; c.moveTo(x,y); c.lineTo(x-3,y+13); } c.lineWidth=1.6; c.strokeStyle='rgba(90,140,190,'+a*.5+')'; c.stroke(); } }
  function works(c,dt){ if(!S.fireworks) return; if(R()<dt*1.1){ var x=rnd(W*.08,W*.92), y=rnd(H*.04,H*.3), col=pick(['#FFD04A','#FF6B6B','#6BD4FF','#9CFF8F','#FF9CF0']); for(var i=0;i<34;i++){ var a=i/34*TAU, v=rnd(70,140); boom.push({x:x,y:y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,l:1.7,c:col}); } }
    for(i=boom.length-1;i>=0;i--){ var p=boom[i]; p.l-=dt; if(p.l<=0){ boom.splice(i,1); continue; } p.vx*=1-dt*1.3; p.vy=p.vy*(1-dt*1.3)+38*dt; p.x+=p.vx*dt; p.y+=p.vy*dt; c.globalAlpha=clamp(p.l,0,1); line(c,[p.x,p.y,p.x-p.vx*.07,p.y-p.vy*.07],2.4,p.c); } c.globalAlpha=1; }

  function draw(dt){
    var u=U(), G=gy(), oy=H-FH; ca.clearRect(0,0,W,H); drawClouds(ca,dt); shower(ca,dt); works(ca,dt); drawBirds(ca,dt,false); drawPuffs(ca,dt,true); lightsAndSmoke(ca,dt); waves(ca);
    for(var i=drops.length-1;i>=0;i--){ var d=drops[i]; d.y+=46*dt; d.s+=dt; var x=d.x+Math.sin(d.s*1.6)*12; ca.save(); ca.translate(x,d.y); ca.rotate(Math.sin(d.s*1.6)*.12); line(ca,[-8,-22,-19,-44],1.3,'#FFFFFF'); line(ca,[8,-22,19,-44],1.3,'#FFFFFF'); ca.beginPath(); ca.arc(0,-42,21,Math.PI,0); ca.quadraticCurveTo(14,-47,7,-42); ca.quadraticCurveTo(0,-47,-7,-42); ca.quadraticCurveTo(-14,-47,-21,-42); ca.fillStyle='#FFFFFF'; ca.fill(); ca.beginPath(); ca.moveTo(-7,-42); ca.quadraticCurveTo(-7,-60,0,-63); ca.quadraticCurveTo(7,-60,7,-42); ca.quadraticCurveTo(0,-47,-7,-42); ca.fillStyle='#D3282F'; ca.fill(); gift(ca,0,0,.95,0,d.col,'#FFE29A'); ca.restore(); if(d.y>=G+4){ drops.splice(i,1); guests.push({kind:'gift',x:x,dir:1,dy:4,l:25,col:d.col,p:0}); splat(x,G,'snow'); if(folk[0]&&folk[0].st==='idle') to(pick(folk),'cheer',1.8); } }
    drawBits(ca,dt); cf.clearRect(0,0,W,FH); cf.save(); cf.translate(0,-oy); drawBirds(cf,dt,true);
    var all=folk.map(function(f){ return {f:f,y:f.dy}; }).concat(guests.map(function(g){ return {g:g,y:g.kind==='hat'?99:g.dy}; })).sort(function(a,b){ return a.y-b.y; });
    all.forEach(function(a){ if(a.f){ var f=a.f; if(!S.still) step(f,dt); cf.save(); cf.translate(f.x,G+f.dy*u); cf.scale(f.dir*u,u); DRAW[f.kind](cf,f,t); cf.restore(); } else if(drawGuest(cf,a.g,dt)) a.g.gone=true; });
    guests=guests.filter(function(g){ return !g.gone; }); drawToss(cf,dt); drawPuffs(cf,dt,false); cf.restore();
    if(S.scene==='christmas'&&t-capAt>.7){ capAt=t; twinkleBulbs(); }
  }
  function direct(dt){ wait.guest-=dt; wait.sky-=dt; wait.gust-=dt; if(wait.guest<=0&&!guests.some(function(g){ return g.kind!=='gift'&&g.kind!=='hat'; })){ invite(); wait.guest=rnd(9,20); }
    if(wait.sky<=0){ var k=S.scene; wait.sky=k==='christmas'?rnd(60,100):rnd(22,45); fly({christmas:'sleigh',winter:'bird',spring:'butterfly',summer:R()<.5?'boat':'gull',fall:'geese'}[k],R()<.5?1:-1); }
    if(wait.gust<=0){ wait.gust=rnd(25,50); gust=R()<.5?1:-1; } if(S.scene==='spring'){ wait.shower-=dt; if(wait.shower<=0){ wait.shower=rnd(150,260); bows=15; } } }
  function tick(now){ raf=requestAnimationFrame(tick); if(!last) last=now; var gap=now-last; if(gap<1000/fps-3) return; last=now; var dt=Math.min(gap/1000,.08), a=performance.now(); t+=dt; direct(dt); draw(dt);
    // a slow tablet: softer first, then fewer frames
    spent+=performance.now()-a; if(gap<400&&gap>1000/fps*1.7) slow++; if(++frames>=90){ if((spent/frames>17||slow>45)&&(q>1||fps>20)){ if(q>1){ q=1; resize(); paintBack(); paintCaps(); } else fps=20; } frames=0; spent=0; slow=0; } }
  function start(){ cancelAnimationFrame(raf); last=0; if(on&&!S.still&&!document.hidden) raf=requestAnimationFrame(tick); }
  function vis(){ start(); }
  function key(){ return [S.scene,S.evening,S.still,S.strip,S.people.join(),W,H].join('|'); }
  var was='', sceneWas='';
  var api={
    show:function(host){ if(on) return; on=true; host.insertBefore(back,host.firstChild); [back,air].forEach(function(e){ host.appendChild(e); }); [caps,front].forEach(function(e){ host.appendChild(e); }); document.addEventListener('visibilitychange',vis); },
    /** Settings from the app: scene, evening, still, fireworks, people (their colors), pets, strip (height in px). Cheap to call again with the same ones. */
    set:function(n){ for(var k in n) S[k]=n[k]; if(reduced) S.still=true; if(!on) return; if(room()[0]!==W||room()[1]!==H||S.strip!==api.strip){ api.strip=S.strip; resize(); } var kk=key(); if(kk===was) return; was=kk; paintBack(); paintCaps(); var sk=S.scene+S.people.join()+W; if(sk!==sceneWas){ sceneWas=sk; birds=[]; settle(); } seedBits(); if(S.still){ t=1; draw(0); } start(); },
    /** Where the cards are, for the snow on top; now = today's card; gap = the middle of the free space up top, for the sun or moon. */
    cards:function(list,now,gap){ var j=JSON.stringify([list,now]); gap=Math.round((gap||0)/24)*24; if(on&&gap!==orb){ orb=gap; if(cb) paintBack(); } if(j===api.cj) return; api.cj=j; cards=list; today=now; if(on&&cc) paintCaps(); },
    /** A tap on the strip: whoever is there jumps, or a snowball comes flying. True when it hit someone. */
    tap:function(x,y){ if(S.still||y<H-S.strip-30) return false; var u=U(), hit=null; folk.forEach(function(f){ if(Math.abs(f.x-x)<48*u) hit=f; }); if(hit){ hit.fired=false; to(hit,'cheer',1.2); for(var i=0;i<12;i++) puffs.push({x:hit.x,y:gy()-100*u,vx:rnd(-110,110),vy:rnd(-190,-60),r:2+R()*2,l:1.1,m:1.1,c:pick(['#FFD04A','#FF6B6B','#6BD4FF',hit.col]),g:330,star:1}); return true; } if(y>H-S.strip){ folk.forEach(function(f){ if(f.st!=='hit'){ f.fired=false; f.tx=clamp(x+(f.seed>1?50:-50),40,W-40); f.dir=f.tx>f.x?1:-1; f.fast=true; to(f,'run',20); } }); return true; } return false; },
    /** Something got done: everyone jumps. */
    cheer:function(){ if(S.still) return; folk.forEach(function(f){ f.fired=false; f.noHat=false; to(f,'cheer',2.4); for(var i=0;i<14;i++) puffs.push({x:f.x,y:gy()-90*U(),vx:rnd(-150,150),vy:rnd(-260,-90),r:2+R()*2.4,l:1.5,m:1.5,c:pick(['#FFD04A','#FF6B6B','#6BD4FF','#8FE388',f.col]),g:360,star:1}); }); },
    send:function(g){ if(g==='shower') bows=15; else if(['sleigh','bird','geese','gull','butterfly','boat','dolphin'].indexOf(g)>=0) fly(g,1); else send(g); },
    /** For pictures and tests: move time along without waiting. */
    skip:function(sec){ for(var i=0;i<sec*30;i++){ t+=1/30; direct(1/30); draw(1/30); } },
    hide:function(){ if(!on) return; on=false; cancelAnimationFrame(raf); document.removeEventListener('visibilitychange',vis); [back,air,caps,front].forEach(function(e){ if(e.parentNode) e.parentNode.removeChild(e); e.width=e.height=0; }); was=''; sceneWas=''; api.cj=''; api.strip=0; }
  };
  return api;
}
window.KitchenScene={make:make,SCENES:SCENES,sceneFor:sceneFor,eveningAt:eveningAt,fireworksOn:fireworksOn};
})();

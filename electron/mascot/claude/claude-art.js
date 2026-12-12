/* Rectangle-built Claude pixel mascot. Requires GSAP 3.15.1. */
(function (root) {
  "use strict";
  const SVG = `<svg class="claude-art" viewBox="0 0 105 112" role="img" aria-label="Claude mascot">
    <defs>
      <clipPath id="claude-ground"><rect x="0" y="0" width="105" height="105"/></clipPath>
      <clipPath id="claude-box"><rect x="0" y="0" width="105" height="112"/></clipPath>
    </defs>
    <g class="confetti confetti-a" clip-path="url(#claude-box)"></g><g class="confetti confetti-b" clip-path="url(#claude-box)"></g>
    <g class="legs" clip-path="url(#claude-ground)">
      <rect class="leg leg-0" x="21" y="91" width="7" height="14"/><rect class="leg leg-1" x="35" y="91" width="7" height="14"/>
      <rect class="leg leg-2" x="63" y="91" width="7" height="14"/><rect class="leg leg-3" x="77" y="91" width="7" height="14"/>
    </g>
    <rect class="shadow" x="21" y="105" width="63" height="7"/>
    <rect class="ball" x="78" y="98" width="7" height="7" display="none"/>
    <g class="upper">
      <rect class="hand hand-left" x="0" y="63" width="14" height="14"/>
      <rect class="body" x="14" y="42" width="77" height="49"/>
      <g class="eyes"><rect class="eye eye-left" x="28" y="56" width="7" height="14"/><rect class="eye eye-right" x="70" y="56" width="7" height="14"/></g>
      <rect class="hand hand-right" x="91" y="63" width="14" height="14"/>
      <rect class="cup" x="93" y="52" width="10" height="11" fill="#6FB7E9" display="none"/>
      <g class="baton" display="none"><rect x="100" y="45" width="3" height="18"/></g>
      <g class="rope-t" display="none"><rect x="5" y="33" width="2" height="30"/><rect x="98" y="33" width="2" height="30"/><rect x="5" y="31" width="95" height="2"/></g>
      <g class="broom" display="none"><rect class="stick" x="96" y="38" width="3" height="60"/><rect class="bristles" x="89" y="96" width="17" height="9"/></g>
      <g class="book" display="none"><rect class="page-l" x="33" y="74" width="19" height="15"/><rect class="page-r" x="53" y="74" width="19" height="15"/><rect class="spine" x="52" y="73" width="1" height="17"/><rect class="flip" x="53" y="74" width="19" height="15"/></g>
    </g>
    <g class="rope-b" display="none"><rect x="5" y="70" width="2" height="31"/><rect x="98" y="70" width="2" height="31"/><rect x="5" y="100" width="95" height="2"/></g>
    <rect class="bball" x="95" y="84" width="7" height="7" display="none"/>
    <g class="laptop" display="none"><rect class="lid" x="27" y="77" width="51" height="12"/><rect class="logo" x="50" y="81" width="5" height="4"/><rect class="base" x="4" y="89" width="97" height="4"/></g>
  </svg>`;
  const REDUCED = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const colors = ["#F4B942", "#F08A5D", "#7CB9A8", "#E7C95B", "#D85D58", "#D9A6C8"];
  const particleOffsets = [-28,-35,-42,-35,-28,-21,-14,0];
  const particles = [[-7,-7,3.5,3.5],[-3.5,-14,3.5,3.5],[3.5,-10.5,3.5,3.5],[7,-3.5,3.5,3.5],[-7,3.5,3.5,3.5],[0,7,3.5,3.5],[7,10.5,3.5,3.5],[-3.5,14,3.5,3.5]];
  function get(el) { return el && el.__claude; }
  function clearMove(c) { if (c.move) { c.move.kill(); c.move = null; c.props = true; } if (c.props) { gsap.set([c.ball,c.bball,c.ropeT,c.ropeB,c.cup,c.baton,c.broom,c.book,c.flip],{display:"none",clearProps:"transform"}); gsap.set([...c.legs,...c.hands,c.eyes,c.upper],{x:0,y:0,rotation:0,scaleY:1}); gsap.set(c.shadow,{scaleX:1,opacity:.5}); if(c.el.dataset.state==="sleep") gsap.set(c.eyes,{scaleY:.08}); c.props=false; } if (c.annoyed) { c.eyeRects.forEach((eye)=>{eye.setAttribute("y",c.el.dataset.state==="sad"?"61":"56");eye.setAttribute("height",c.el.dataset.state==="sad"?"7":"14");}); gsap.set(c.hands,{y:0}); c.annoyed=false; } }
  function clearState(c) { if (c.stateTl) { c.stateTl.kill(); c.stateTl = null; } }
  function stopAll(c) { clearMove(c); clearState(c); if (c.blinkTl) c.blinkTl.kill(); c.blinkTl = null; if (c.blinkTimer) clearTimeout(c.blinkTimer); c.blinkTimer = null; }
  function blink(c, duration) {
    if (REDUCED || c.el.dataset.state === "sleep" || c.el.dataset.state === "think" || c.el.dataset.state === "talk") return;
    if (c.blinkTl) c.blinkTl.kill();
    c.blinkTl = gsap.timeline({onComplete: () => { c.blinkTl = null; scheduleBlink(c); }});
    c.blinkTl.to(c.eyes, {scaleY:.08, transformOrigin:"center center", duration:duration || .07, ease:"power1.in"}).to(c.eyes, {scaleY:1, duration:.1, ease:"power1.out"});
  }
  function scheduleBlink(c) {
    if (REDUCED || ["sleep","think","talk","work"].includes(c.el.dataset.state) || c.dead) return;
    c.blinkTimer = setTimeout(() => { c.blinkTimer = null; blink(c); }, 2500 + Math.random() * 4000);
  }
  function set(el, state) {
    const c = get(el);
    if (!c || !["idle","listen","think","talk","sad","sleep","work"].includes(state)) return;
    stopAll(c); el.dataset.state = state;
    c.eyeRects.forEach((eye,i)=>{ eye.setAttribute("x",i?"70":"28"); eye.setAttribute("y",state==="sad"?"61":"56"); eye.setAttribute("width","7"); eye.setAttribute("height",state==="sad"?"7":"14"); });
    gsap.set([c.upper,c.eyes,...c.legs,c.shadow], {clearProps:"transform,opacity"});
    gsap.set(c.hands, {clearProps:"transform"});
    gsap.set(c.legs, {svgOrigin:"52.5 91"}); gsap.set(c.upper, {svgOrigin:"52.5 91"});
    gsap.set(c.hands,{y:0});
    if (state === "sleep") { gsap.set(c.eyes,{scaleY:.08,transformOrigin:"center center"}); gsap.set(c.upper,{y:7}); }
    if (state === "sad") gsap.set(c.upper,{y:7});
    if (state === "listen") {
      if (!REDUCED) c.stateTl=gsap.timeline().to(c.eyes,{x:0,y:-3.5,duration:.22,ease:"power2.out"}).to(c.upper,{x:-1.75,y:-2,duration:.22,ease:"power2.out"},"<").to(c.legs,{scaleY:(i)=>[1.12,1.1,1.08,1.06][i],duration:.22,ease:"power2.out"},"<");
    }
    if (state === "think" && !REDUCED) c.stateTl=gsap.timeline({repeat:-1}).to(c.upper,{y:-1.75,duration:.55,ease:"sine.inOut"}).to(c.upper,{y:0,duration:.55,ease:"sine.inOut"}).to(c.eyes,{x:3.5,y:-1.75,duration:.3,ease:"power2.inOut"},0).to(c.eyes,{x:0,y:0,duration:.3,ease:"power2.inOut"},.55);
    if (state === "talk" && !REDUCED) c.stateTl=gsap.timeline({repeat:-1}).to(c.upper,{y:-1.75,duration:.28,ease:"sine.inOut"}).to(c.upper,{y:0,duration:.28,ease:"sine.inOut"}).to(c.hands[1],{rotation:-7,svgOrigin:"98 70",duration:.28,ease:"sine.inOut"},0).to(c.hands[1],{rotation:0,duration:.28,ease:"sine.inOut"},.28);
    gsap.set(c.laptop,{display:state==="work"?"inline":"none"});
    if (state === "work") {
      // typing on a laptop: hands on the keys, eyes on the screen, a glance up now and then
      gsap.set(c.hands,{y:12,x:(i)=>i?-3:3}); gsap.set(c.eyes,{y:3.5});
      if (!REDUCED) { const tl=c.stateTl=gsap.timeline({repeat:-1});
        for(let i=0;i<8;i++) tl.to(c.hands[i%2],{y:7,duration:.12,ease:"steps(1)"}).to(c.hands[i%2],{y:12,duration:.12,ease:"steps(1)"});
        tl.to(c.eyes,{y:0,x:-1.75,duration:.15,ease:"steps(1)"},1.2).to(c.eyes,{y:3.5,x:0,duration:.15,ease:"steps(1)"},1.75)
          .to(c.upper,{y:-1,duration:.12,ease:"steps(1)"},.5).to(c.upper,{y:0,duration:.12,ease:"steps(1)"},1.4); }
    }
    if (state !== "sleep" && state !== "think" && state !== "talk" && state !== "work") scheduleBlink(c);
  }
  function play(el, move, ms) {
    const c=get(el); if(!c||!["blink","hop","double-jump","look-around","sway","celebrate","annoyed","walk-left","walk-right","climb-up","climb-down","wave","juggle","stretch","drink","sweep","conduct","read","dribble","jump-rope","kick","pushups"].includes(move)) return;
    if(move==="climb-up"||move==="climb-down") move=move==="climb-up"?"walk-right":"walk-left"; // the page turns the art onto the wall
    if(move==="blink"){blink(c,.07);return;}
    clearMove(c); const dur=Math.max(.2,(Number(ms)||700)/1000); if(REDUCED)return;
    const tl=c.move=gsap.timeline({onComplete:()=>{if(c.move===tl)c.move=null;}});
    if(move==="walk-left"||move==="walk-right") {
      // feet patter in place while the window itself slides; eyes look where it is going
      c.props=true; const d=move==="walk-left"?-1:1, n=Math.max(1,Math.round(dur/.28)), A=[c.legs[0],c.legs[2]], B=[c.legs[1],c.legs[3]];
      tl.to(c.eyes,{x:d*3.5,duration:.1});
      for(let i=0;i<n;i++) tl.to(A,{y:-3.5,duration:.14,ease:"steps(1)"}).to(B,{y:0,duration:.14,ease:"steps(1)"},"<").to(c.upper,{y:-1.75,duration:.14,ease:"steps(1)"},"<")
        .to(A,{y:0,duration:.14,ease:"steps(1)"}).to(B,{y:-3.5,duration:.14,ease:"steps(1)"},"<").to(c.upper,{y:0,duration:.14,ease:"steps(1)"},"<");
      tl.to([...c.legs,c.eyes],{x:0,y:0,duration:.1});
      return;
    }
    if(move==="wave") {
      // hand up by the head, three waves: "hey, over here"
      c.props=true;
      tl.to(c.hands[1],{y:-28,duration:.18,ease:"power2.out"}).to(c.eyes,{x:-3.5,y:-1.75,duration:.18},"<");
      for(let i=0;i<3;i++) tl.to(c.hands[1],{x:-3.5,duration:.14,ease:"steps(1)"}).to(c.hands[1],{x:3.5,duration:.14,ease:"steps(1)"});
      tl.to(c.hands[1],{x:0,y:0,duration:.2,ease:"power2.in"}).to(c.eyes,{x:0,y:0,duration:.2},"<");
      return;
    }
    if(move==="juggle") {
      // sports: keepy-uppy with a pixel ball, then it rolls away
      c.props=true; gsap.set(c.ball,{display:"inline",x:0,y:0,opacity:1});
      for(let i=0;i<3;i++){const t=i*.8; tl.to(c.legs[3],{y:-7,duration:.08,ease:"steps(1)"},t).to(c.legs[3],{y:0,duration:.08,ease:"steps(1)"},t+.12)
        .to(c.ball,{y:-70,duration:.38,ease:"sine.out"},t).to(c.ball,{y:0,duration:.34,ease:"sine.in"},t+.38)
        .to(c.eyes,{y:-3.5,duration:.3},t).to(c.eyes,{y:0,duration:.3},t+.4);}
      tl.to(c.legs[3],{y:-7,duration:.08,ease:"steps(1)"},2.4).to(c.ball,{x:24,opacity:0,duration:.5,ease:"power1.out"},2.4).to(c.legs[3],{y:0,duration:.08},2.52).set(c.ball,{display:"none"},2.9);
      return;
    }
    if(move==="stretch") {
      c.props=true;
      tl.to(c.hands,{y:-38,duration:.35,ease:"power2.out"}).to(c.upper,{scaleY:1.08,duration:.35,ease:"power2.out"},"<").to(c.eyes,{scaleY:.3,transformOrigin:"center center",duration:.35},"<")
        .to({},{duration:.6}).to(c.hands,{y:0,duration:.3,ease:"power2.in"}).to(c.upper,{scaleY:1,duration:.3},"<").to(c.eyes,{scaleY:1,duration:.3},"<");
      return;
    }
    if(move==="drink") {
      // a glass of water in the right hand, raised twice
      c.props=true; gsap.set(c.cup,{display:"inline",x:0,y:0,rotation:0});
      for(let i=0;i<2;i++) tl.to([c.hands[1],c.cup],{y:-14,duration:.3,ease:"power2.out"}).to(c.cup,{rotation:-35,svgOrigin:"98 52",duration:.25},">-.05").to(c.eyes,{scaleY:.3,transformOrigin:"center center",duration:.2},"<")
        .to({},{duration:.4}).to(c.cup,{rotation:0,duration:.2}).to([c.hands[1],c.cup],{y:0,duration:.25,ease:"power2.in"}).to(c.eyes,{scaleY:1,duration:.2},"<");
      tl.set(c.cup,{display:"none"});
      return;
    }
    if(move==="double-jump") {
      // petting: two happy jumps, arms up, eyes squeezed shut (after clawd-pet's double-jump)
      c.props=true;
      for(let k=0;k<2;k++){const t=k*.5; tl.to(c.upper,{y:4,scaleY:.9,duration:.08,ease:"power2.in"},t).to(c.hands,{y:-14,duration:.08},t)
        .to(c.eyes,{scaleY:.25,transformOrigin:"center center",duration:.06},t)
        .to(c.upper,{y:-18,scaleY:1.06,duration:.2,ease:"sine.out"},t+.08).to(c.shadow,{scaleX:.6,opacity:.25,transformOrigin:"center center",duration:.2},t+.08)
        .to(c.upper,{y:0,scaleY:1,duration:.18,ease:"power2.in"},t+.28).to(c.shadow,{scaleX:1,opacity:.5,duration:.18},t+.28);}
      tl.to(c.hands,{y:0,duration:.15},1.0).to(c.eyes,{scaleY:1,duration:.1},1.05);
      return;
    }
    if(move==="sweep") {
      // housekeeping: a broom swept left and right, feet shuffling
      c.props=true; gsap.set(c.broom,{display:"inline",rotation:0,svgOrigin:"97 63"}); gsap.set(c.hands[1],{y:-3});
      for(let k=0;k<6;k++){const d=k%2?1:-1; tl.to(c.broom,{rotation:18*d,duration:.22,ease:"sine.inOut"}).to(c.upper,{x:1.75*d,duration:.22,ease:"sine.inOut"},"<").to(c.legs[k%4],{y:-2,duration:.11,ease:"steps(1)"},"<").to(c.legs[k%4],{y:0,duration:.11,ease:"steps(1)"},">");}
      tl.to(c.broom,{rotation:0,duration:.15}).to(c.upper,{x:0,duration:.15},"<");
      return;
    }
    if(move==="conduct") {
      // conducting an orchestra only it can hear: baton up and down, eyes closed, swaying
      c.props=true; gsap.set(c.baton,{display:"inline",rotation:0,svgOrigin:"101 63"});
      gsap.set(c.eyes,{scaleY:.25,transformOrigin:"center center"});
      for(let k=0;k<4;k++){ tl.to([c.hands[1],c.baton],{y:-14,duration:.2,ease:"power2.out"}).to(c.baton,{rotation:-25,duration:.2},"<").to(c.upper,{rotation:-2,duration:.2},"<")
        .to([c.hands[1],c.baton],{y:0,duration:.2,ease:"power2.in"}).to(c.baton,{rotation:15,duration:.2},"<").to(c.upper,{rotation:2,duration:.2},"<").to(c.hands[0],{y:k%2?-4:0,duration:.2},"<"); }
      tl.to([c.upper,c.baton,...c.hands],{rotation:0,y:0,duration:.2}).to(c.eyes,{scaleY:1,duration:.1});
      return;
    }
    if(move==="read") {
      // a book held in both hands, eyes moving along the lines, one page turned
      c.props=true; gsap.set(c.book,{display:"inline"}); gsap.set(c.flip,{display:"inline",scaleX:1,svgOrigin:"53 81"});
      gsap.set(c.hands,{y:8,x:(i)=>i?-9:9}); gsap.set(c.eyes,{y:3});
      for(let k=0;k<3;k++) tl.to(c.eyes,{x:-2,duration:.25,ease:"steps(1)"}).to(c.eyes,{x:2,duration:.45,ease:"steps(2)"});
      tl.to(c.flip,{scaleX:-1,duration:.35,ease:"power1.inOut"}).to(c.eyes,{x:-2,duration:.3,ease:"steps(1)"}).to(c.eyes,{x:2,duration:.5,ease:"steps(2)"}).set(c.book,{display:"none"}).to([...c.hands,c.eyes],{x:0,y:0,duration:.15});
      return;
    }
    if(move==="dribble") {
      // sports: a basketball bounced four times from the right hand; the hand pumps, the eyes follow
      c.props=true; gsap.set(c.bball,{display:"inline",x:0,y:0,opacity:1}); tl.to(c.eyes,{x:1.75,duration:.1});
      for(let k=0;k<4;k++){const t=.1+k*.6; tl.to(c.hands[1],{y:7,duration:.1,ease:"steps(1)"},t).to(c.bball,{y:14,duration:.25,ease:"power2.in"},t+.05).to(c.eyes,{y:3.5,duration:.1,ease:"steps(1)"},t+.1)
        .to(c.hands[1],{y:0,duration:.2,ease:"steps(1)"},t+.3).to(c.bball,{y:0,duration:.25,ease:"power2.out"},t+.3).to(c.eyes,{y:0,duration:.1,ease:"steps(1)"},t+.4);}
      tl.to([...c.hands,c.eyes],{x:0,y:0,duration:.1},2.5).set(c.bball,{display:"none"},2.6);
      return;
    }
    if(move==="jump-rope") {
      // sports: four small jumps; the rope swaps between over the head and under the feet each half-turn
      c.props=true; gsap.set(c.ropeT,{display:"inline"}); gsap.set(c.ropeB,{display:"none"});
      for(let k=0;k<4;k++){const t=k*.6; tl.set(c.ropeT,{display:"none"},t+.25).set(c.ropeB,{display:"inline"},t+.25)
        .to(c.upper,{y:-7,duration:.1,ease:"steps(1)"},t+.25).to(c.legs,{y:-3.5,duration:.1,ease:"steps(1)"},t+.25).to(c.eyes,{y:-1.75,duration:.1,ease:"steps(1)"},t+.25)
        .to([c.upper,...c.legs,c.eyes],{y:0,duration:.1,ease:"steps(1)"},t+.45).set(c.ropeB,{display:"none"},t+.5).set(c.ropeT,{display:"inline"},t+.5);}
      tl.set([c.ropeT,c.ropeB],{display:"none"},2.45);
      return;
    }
    if(move==="kick") {
      // sports: wind the right leg back, kick the ball off to the right in an arc, arms balancing
      c.props=true; gsap.set(c.ball,{display:"inline",x:7,y:0,opacity:1});
      tl.to(c.legs[3],{x:-7,y:-3.5,duration:.2,ease:"steps(1)"},0).to(c.hands[0],{y:-7,duration:.2,ease:"steps(1)"},0).to(c.hands[1],{y:3.5,duration:.2,ease:"steps(1)"},0).to(c.upper,{x:-1.75,duration:.2,ease:"steps(1)"},0).to(c.eyes,{x:3.5,y:3.5,duration:.2,ease:"steps(1)"},0)
        .to(c.legs[3],{x:3.5,y:-3.5,duration:.08,ease:"steps(1)"},.7).to(c.hands[0],{y:3.5,duration:.08,ease:"steps(1)"},.7).to(c.hands[1],{y:-7,duration:.08,ease:"steps(1)"},.7).to(c.upper,{x:1.75,duration:.08,ease:"steps(1)"},.7)
        .to(c.ball,{x:17.5,duration:1.3,ease:"power1.out"},.78).to(c.ball,{y:-35,duration:.6,ease:"sine.out"},.78).to(c.ball,{y:-14,duration:.7,ease:"sine.in"},1.38).to(c.ball,{opacity:0,duration:.6,ease:"none"},1.5)
        .to(c.eyes,{x:3.5,y:-3.5,duration:.1,ease:"steps(1)"},.8).to(c.eyes,{y:0,duration:.1,ease:"steps(1)"},1.6)
        .to([c.legs[3],...c.hands,c.upper,c.eyes],{x:0,y:0,duration:.15,ease:"power2.out"},2.2).set(c.ball,{display:"none",x:0,y:0},2.4);
      return;
    }
    if(move==="pushups") {
      // sports: lean down onto the hands (legs just sink 7 and the ground clip trims them to half length), four push-ups (squinting on the way up), then stand back up
      c.props=true;
      tl.to(c.upper,{y:7,duration:.25,ease:"steps(2)"},0).to(c.legs,{y:7,duration:.25,ease:"steps(2)"},0).to(c.hands,{y:21,duration:.25,ease:"steps(2)"},0);
      for(let k=0;k<4;k++){const t=.3+k*.5; tl.to(c.upper,{y:14,duration:.1,ease:"steps(1)"},t).to(c.hands,{y:14,duration:.1,ease:"steps(1)"},t).to(c.eyes,{scaleY:1,transformOrigin:"center center",duration:.1},t)
        .to(c.upper,{y:7,duration:.1,ease:"steps(1)"},t+.25).to(c.hands,{y:21,duration:.1,ease:"steps(1)"},t+.25).to(c.eyes,{scaleY:.3,transformOrigin:"center center",duration:.1},t+.25);}
      tl.to(c.eyes,{scaleY:1,duration:.1},2.3).to([c.upper,...c.hands],{y:0,duration:.2,ease:"steps(2)"},2.3).to(c.legs,{y:0,duration:.2,ease:"steps(2)"},2.3);
      return;
    }
    if(move==="hop") {
      tl.addLabel("crouch").to(c.upper,{y:5.25,scaleY:.88,duration:.1,ease:"power3.in"}).to(c.hands,{y:7,duration:.1,ease:"power3.in"},"<")
        .addLabel("jump").to(c.upper,{y:-20,scaleY:1.08,duration:.42,ease:"sine.out"}).to(c.hands,{y:-17.5,duration:.42,ease:"sine.out"},"<")
        .to(c.shadow,{scaleX:.55,opacity:.25,transformOrigin:"center center",duration:.42,ease:"sine.out"},"<")
        .addLabel("land").to(c.upper,{y:0,scaleY:1,duration:.2,ease:"power3.in"}).to(c.hands,{y:3.5,duration:.05,ease:"power2.out"},"<").to(c.hands,{y:0,duration:.16,ease:"power2.out"}).to(c.shadow,{scaleX:1,opacity:.5,duration:.2,ease:"power2.out"},"<");
    } else if(move==="look-around") {
      tl.to(c.eyes,{x:-3.5,duration:.4,ease:"power2.out"}).to(c.upper,{rotation:-3,x:-3.5,y:-3.5,duration:.4,ease:"power2.out"},"<").to(c.legs,{rotation:(i)=>[-7,-8,-8,-9][i],scaleY:(i)=>[1.35,1.3,1.2,1.15][i],duration:.4,ease:"power2.out"},"<").to(c.eyes,{x:3.5,duration:.35,ease:"power2.inOut"}).to(c.eyes,{x:0,duration:.45,ease:"power2.out"}).to([c.upper,...c.legs],{x:0,y:0,rotation:0,scaleY:1,duration:.4,ease:"power2.out"},"<");
    } else if(move==="sway") tl.to(c.upper,{rotation:-3.5,x:-3.5,duration:dur*.3,ease:"sine.inOut"}).to(c.upper,{rotation:3.5,x:3.5,duration:dur*.4,ease:"sine.inOut"}).to(c.upper,{rotation:0,x:0,duration:dur*.3,ease:"sine.inOut"});
    else if(move==="annoyed") {
      c.annoyed=true;
      tl.to(c.eyeRects,{attr:{y:63,height:7},duration:.01}).to(c.hands,{y:7,duration:.08,ease:"power2.in"},0)
        .to(c.upper,{x:-3.5,duration:.08,ease:"steps(1)"},0).to(c.upper,{x:3.5,duration:.08,ease:"steps(1)"}).to(c.upper,{x:-3.5,duration:.08,ease:"steps(1)"}).to(c.upper,{x:3.5,duration:.08,ease:"steps(1)"}).to(c.upper,{x:-3.5,duration:.08,ease:"steps(1)"}).to(c.upper,{x:3.5,duration:.08,ease:"steps(1)"}).to(c.upper,{x:0,duration:.08,ease:"steps(1)"}).to(c.hands,{y:0,duration:.12,ease:"power2.out"},"<");
      tl.call(()=>{c.eyeRects.forEach((eye)=>{eye.setAttribute("y",el.dataset.state==="sad"?"61":"56");eye.setAttribute("height",el.dataset.state==="sad"?"7":"14");});c.annoyed=false;});
    } else {
      const burst=(group,x,delay,mirror)=>{group.replaceChildren();particles.forEach((p,i)=>{const r=document.createElementNS("http://www.w3.org/2000/svg","rect");r.setAttribute("x",x+p[0]);r.setAttribute("y",63+p[1]);r.setAttribute("width",p[2]);r.setAttribute("height",p[3]);r.setAttribute("fill",colors[i%colors.length]);group.appendChild(r);});const pt=gsap.timeline({delay});pt.set(group,{display:"inline",x:0,y:0,scaleX:mirror?-1:1,opacity:1});particleOffsets.forEach((y,i)=>pt.set(group,{y,x:mirror?-x:x,opacity:1-i/8},i*.125));pt.set(group,{display:"none"},1);tl.add(pt,0);};
      for(let f=0;f<8;f++){const t=f*.125;tl.to(c.upper,{rotation:f%2?3:-3,y:f%2?-3.5:0,duration:.125,ease:"steps(1)"},t).to(c.hands[f%2],{y:-7,duration:.125,ease:"steps(1)"},t).to(c.legs[f%2?0:3],{y:f%2?-3.5:0,duration:.125,ease:"steps(1)"},t);}
      tl.to([c.upper,...c.hands,...c.legs],{rotation:0,x:0,y:0,duration:.2,ease:"power2.out"},1);burst(c.confetti[0],84,.125,false);burst(c.confetti[1],21,.75,true);
    }
  }
  root.Mascot={mount(el){if(!el)return;if(get(el))stopAll(get(el));el.innerHTML=SVG;const svg=el.querySelector("svg");const c={el,svg,upper:svg.querySelector(".upper"),eyes:svg.querySelector(".eyes"),eyeRects:[...svg.querySelectorAll(".eye")],hands:[...svg.querySelectorAll(".hand")],legs:[...svg.querySelectorAll(".leg")],shadow:svg.querySelector(".shadow"),confetti:[...svg.querySelectorAll(".confetti")],ball:svg.querySelector(".ball"),cup:svg.querySelector(".cup"),laptop:svg.querySelector(".laptop"),baton:svg.querySelector(".baton"),bball:svg.querySelector(".bball"),ropeT:svg.querySelector(".rope-t"),ropeB:svg.querySelector(".rope-b"),broom:svg.querySelector(".broom"),book:svg.querySelector(".book"),flip:svg.querySelector(".flip"),props:false,dead:false,blinkTl:null};el.__claude=c;el.dataset.state="idle";gsap.set(c.legs,{svgOrigin:"52.5 91"});gsap.set(c.upper,{svgOrigin:"52.5 91"});scheduleBlink(c);},set,play,
    look(el,dx,dy){const c=get(el);if(!c||REDUCED||el.dataset.state==="sleep"||el.dataset.state==="think"||el.dataset.state==="talk"||el.dataset.state==="work")return;gsap.to(c.eyes,{x:Math.max(-1,Math.min(1,Number(dx)||0))*3.5,y:Math.max(-1,Math.min(1,Number(dy)||0))*3.5,duration:.18,ease:"power2.out",overwrite:"auto"});},
    destroy(el){const c=get(el);if(c){stopAll(c);c.dead=true;delete el.__claude;}}
  };
})(typeof window!=="undefined"?window:globalThis);

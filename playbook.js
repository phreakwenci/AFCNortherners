/* Play Breakdown engine — mounts into #pb inside the homepage Playbook section.
   Data: data/plays/<season>/*.json built by scripts/build_plays.py from nflverse. */
(function(){
  'use strict';
  var SEASON = 2026;
  var AFC_NORTH = ['CLE','PIT','CIN','BAL'];
  var TEAM = {
    ARI:['Cardinals','#97233F'], ATL:['Falcons','#A71930'], BAL:['Ravens','#7c4dff'], BUF:['Bills','#00338D'],
    CAR:['Panthers','#0085CA'], CHI:['Bears','#C83803'], CIN:['Bengals','#FB4F14'], CLE:['Browns','#FF3C00'],
    DAL:['Cowboys','#003594'], DEN:['Broncos','#FB4F14'], DET:['Lions','#0076B6'], GB:['Packers','#FFB612'],
    HOU:['Texans','#A71930'], IND:['Colts','#002C5F'], JAX:['Jaguars','#006778'], KC:['Chiefs','#E31837'],
    LA:['Rams','#003594'], LAC:['Chargers','#0080C6'], LV:['Raiders','#A5ACAF'], MIA:['Dolphins','#008E97'],
    MIN:['Vikings','#4F2683'], NE:['Patriots','#C60C30'], NO:['Saints','#D3BC8D'], NYG:['Giants','#0B2265'],
    NYJ:['Jets','#125740'], PHI:['Eagles','#004C54'], PIT:['Steelers','#FFB612'], SEA:['Seahawks','#69BE28'],
    SF:['49ers','#AA0000'], TB:['Buccaneers','#D50A0A'], TEN:['Titans','#4B92DB'], WAS:['Commanders','#FFB612']
  };
  function teamName(t){ return (TEAM[t] && TEAM[t][0]) || t; }
  function teamColor(t){ return (TEAM[t] && TEAM[t][1]) || '#888'; }

  var QUARTERS = [['1','Q1'],['2','Q2'],['3','Q3'],['4','Q4'],['5','OT']];
  var TYPES = [['run','Run'],['pass','Pass'],['sack','Sack'],['scramble','Scramble']];
  var DOWNS = [['1','1st'],['2','2nd'],['3','3rd'],['4','4th']];
  var TAGS = [
    ['pa','Play action',function(p){return !!p.pa;}],
    ['scr','Screen',function(p){return !!p.scr;}],
    ['rpo','RPO',function(p){return !!p.rpo;}],
    ['mo','Motion',function(p){return !!p.mo;}],
    ['deep','Deep shot',function(p){return p.plen==='D';}],
    ['exp','Explosive',function(p){return p.ty==='run'?p.yds>=10:(p.ty!=='sack'&&p.yds>=20);}],
    ['td','Touchdown',function(p){return !!p.td;}],
    ['to','Turnover',function(p){return !!(p.int||p.fl);}],
    ['fd','First down',function(p){return !!p.fd;}],
    ['blz','Blitzed',function(p){return (p.blz||0)>0;}]
  ];
  var TAGFN = {}; TAGS.forEach(function(t){ TAGFN[t[0]] = t[2]; });

  var state = { team:'CLE', side:'off', game:'all', q:{}, ty:{}, dn:{}, tag:{}, clock:'any', search:'' };
  var index = null, cache = {}, visible = [], current = null;

  var root = document.getElementById('pb');
  if (!root) return;
  var $ = function(id){ return document.getElementById('pb-'+id); };

  // ---------- data ----------
  function loadIndex(){
    if (window.PLAYBOOK_INLINE) return Promise.resolve(window.PLAYBOOK_INLINE.index);
    return fetch('data/plays/'+SEASON+'/index.json').then(function(r){
      if(!r.ok) throw new Error('index '+r.status); return r.json();
    });
  }
  function loadGame(id){
    if (cache[id]) return Promise.resolve(cache[id]);
    if (window.PLAYBOOK_INLINE) {
      var g = window.PLAYBOOK_INLINE.games[id];
      return g ? Promise.resolve(cache[id] = g) : Promise.reject(new Error('Game not in test build'));
    }
    return fetch('data/plays/'+SEASON+'/'+id+'.json').then(function(r){
      if(!r.ok) throw new Error('game '+r.status); return r.json();
    }).then(function(g){ return cache[id] = g; });
  }

  // ---------- helpers ----------
  function secs(t){ if(!t) return 0; var a=t.split(':'); return (+a[0])*60 + (+a[1]||0); }
  function ord(n){ return ['','1st','2nd','3rd','4th'][n] || ''; }
  function spot(p){
    if (p.yl == null) return '';
    if (p.yl === 50) return 'midfield';
    return p.yl > 50 ? (p.off+' '+(100-p.yl)) : (p.def+' '+p.yl);
  }
  function qLabel(q){ return q===5?'OT':'Q'+q; }
  var LOC = {L:'left',M:'middle',R:'right'};
  function headline(p){
    var who, s;
    if (p.ty==='run'){
      s = 'Run' + (p.rl ? ' '+LOC[p.rl] : '') + (p.rg ? ' '+p.rg : '');
      who = p.ru;
    } else if (p.ty==='sack'){ s = 'Sack'; who = p.qb; }
    else if (p.ty==='scramble'){ s = 'Scramble' + (p.rl?' '+LOC[p.rl]:''); who = p.ru || p.qb; }
    else {
      s = (p.plen==='D'?'Deep':p.plen==='S'?'Short':'') + ' pass' + (p.pl?' '+LOC[p.pl]:'');
      s = s.trim(); s = s.charAt(0).toUpperCase()+s.slice(1);
      if (!p.c && !p.int) s += ', incomplete';
      if (p.int) s += ', intercepted';
      who = p.rec ? (p.qb||'')+' → '+p.rec : p.qb;
    }
    return { text:s, who:who||'' };
  }
  function gainText(p){
    if (p.ty==='pass' && !p.c) return p.int ? 'INT' : 'Inc';
    var y = p.yds||0; return (y>0?'+':'')+y;
  }

  // ---------- filters UI ----------
  function chips(el, defs, key){
    el.innerHTML = '';
    defs.forEach(function(d){
      var b = document.createElement('button');
      b.type='button'; b.className='pb-chip'; b.textContent=d[1]; b.dataset.v=d[0];
      b.setAttribute('aria-pressed', state[key][d[0]] ? 'true':'false');
      b.onclick = function(){
        if (state[key][d[0]]) delete state[key][d[0]]; else state[key][d[0]] = true;
        b.setAttribute('aria-pressed', state[key][d[0]] ? 'true':'false');
        refresh();
      };
      el.appendChild(b);
    });
  }
  function buildTeamSelect(){
    var sel = $('team'); sel.innerHTML='';
    var g1 = document.createElement('optgroup'); g1.label='AFC North';
    AFC_NORTH.forEach(function(t){ g1.appendChild(new Option(teamName(t)+' ('+t+')', t)); });
    var g2 = document.createElement('optgroup'); g2.label='Rest of the league';
    index.teams.filter(function(t){return AFC_NORTH.indexOf(t)<0;})
      .sort(function(a,b){return teamName(a).localeCompare(teamName(b));})
      .forEach(function(t){ g2.appendChild(new Option(teamName(t)+' ('+t+')', t)); });
    sel.appendChild(g1); sel.appendChild(g2);
    sel.value = state.team;
  }
  function teamGames(){
    return index.games.filter(function(g){ return g.home===state.team || g.away===state.team; });
  }
  function buildGameSelect(){
    var sel = $('game'); sel.innerHTML='';
    var games = teamGames();
    sel.appendChild(new Option('All games ('+games.length+')', 'all'));
    games.forEach(function(g){
      var home = g.home===state.team, opp = home?g.away:g.home;
      var us = home?g.homeScore:g.awayScore, them = home?g.awayScore:g.homeScore;
      var res = us>them?'W':us<them?'L':'T';
      sel.appendChild(new Option('Wk '+g.week+' '+(home?'vs':'@')+' '+opp+' · '+res+' '+us+'-'+them, g.id));
    });
    if (state.game!=='all' && !games.some(function(g){return g.id===state.game;})) state.game='all';
    sel.value = state.game;
  }

  function matches(p){
    if (state.side==='off' && p.off!==state.team) return false;
    if (state.side==='def' && p.def!==state.team) return false;
    var qk = String(Math.min(p.q||1,5));
    if (Object.keys(state.q).length && !state.q[qk]) return false;
    if (Object.keys(state.ty).length && !state.ty[p.ty]) return false;
    if (Object.keys(state.dn).length && !state.dn[String(p.dn)]) return false;
    for (var k in state.tag) if (!TAGFN[k](p)) return false;
    if (state.clock!=='any'){
      var s = secs(p.t);
      if (state.clock==='u2' && s>120) return false;
      if (state.clock==='u5' && s>300) return false;
      if (state.clock==='2min' && !((p.q===2||p.q===4) && s<=120)) return false;
    }
    if (state.search){
      var hay = (p.desc+' '+(p.qb||'')+' '+(p.rec||'')+' '+(p.ru||'')+' '+headline(p).text).toLowerCase();
      var words = state.search.toLowerCase().split(/\s+/).filter(Boolean);
      for (var i=0;i<words.length;i++) if (hay.indexOf(words[i])<0) return false;
    }
    return true;
  }

  var narrow = window.matchMedia('(max-width:820px)');
  function activeFilterCount(){
    return Object.keys(state.q).length + Object.keys(state.ty).length + Object.keys(state.dn).length +
      Object.keys(state.tag).length + (state.clock!=='any'?1:0) + (state.search?1:0) + (state.game!=='all'?1:0);
  }
  var refreshToken = 0;
  function refresh(){
    var n = activeFilterCount();
    $('fsum').textContent = teamName(state.team) + (n ? ' · '+n+' active' : '');
    var token = ++refreshToken;
    var ids = state.game==='all' ? teamGames().map(function(g){return g.id;}) : [state.game];
    $('count').textContent = 'Loading…';
    Promise.all(ids.map(function(id){ return loadGame(id).catch(function(){ return null; }); }))
      .then(function(games){
        if (token !== refreshToken) return;
        renderList(games.filter(Boolean));
      });
  }

  function renderList(games){
    var rows = $('rows'); rows.innerHTML='';
    visible = [];
    var frag = document.createDocumentFragment();
    games.forEach(function(g){
      var plays = g.plays.filter(matches);
      if (!plays.length) return;
      if (games.length>1){
        var h = document.createElement('div'); h.className='pb-ghead';
        var home = g.home===state.team;
        h.textContent = 'WEEK '+g.week+' · '+g.away+' '+g.awayScore+' @ '+g.home+' '+g.homeScore+' · '+plays.length+' plays';
        frag.appendChild(h);
      }
      plays.forEach(function(p){
        var item = {g:g, p:p};
        visible.push(item);
        var b = document.createElement('button');
        b.type='button'; b.className='pb-row'; b.setAttribute('role','listitem');
        var hl = headline(p);
        // EPA is from the offense's view; flip it when we're looking at our defense
        var e = (p.off===state.team ? 1 : -1) * (p.epa || 0);
        var cls = Math.abs(e)<0.05?'flat':e>0?'pos':'neg';
        b.innerHTML =
          '<span class="pb-stripe pb-'+cls+'"></span>'+
          '<span class="pb-when">'+qLabel(p.q)+' '+p.t+'<br>'+(p.dn?ord(p.dn)+' & '+p.tg:'')+'</span>'+
          '<span class="pb-what">'+esc(hl.text)+
            (p.td?'<span class="pb-tag pb-tag-td">TD</span>':'')+((p.int||p.fl)?'<span class="pb-tag pb-tag-to">TO</span>':'')+
            '<small>'+esc(hl.who)+(spot(p)?' · at '+esc(spot(p)):'')+(state.side==='all'?' · '+p.off+' ball':'')+'</small></span>'+
          '<span class="pb-gain">'+gainText(p)+'</span>';
        b.onclick = function(){
          select(item, true, true);
          if (narrow.matches) $('field').scrollIntoView({block:'start', behavior: reduceMotion ? 'auto' : 'smooth'});
        };
        item.el = b;
        frag.appendChild(b);
      });
    });
    rows.appendChild(frag);
    $('count').textContent = visible.length + (visible.length===1?' play':' plays');
    if (!visible.length){
      rows.innerHTML = '<div class="pb-none">No plays match these filters. Try removing one.</div>';
      return;
    }
    // keep the current play if it is still in the list
    var keep = current && visible.filter(function(v){ return v.g.id===current.g.id && v.p.id===current.p.id; })[0];
    if (keep){ markCurrent(keep); } else if (pendingPlay){
      var hit = visible.filter(function(v){ return v.g.id===pendingPlay.g && v.p.id===pendingPlay.p; })[0];
      pendingPlay = null;
      if (hit) select(hit, false);
    }
  }
  function esc(s){ return String(s||'').replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); }

  function markCurrent(item){
    visible.forEach(function(v){ if (v.el) v.el.removeAttribute('aria-current'); });
    if (item && item.el){ item.el.setAttribute('aria-current','true'); }
  }

  // ---------- selection + card ----------
  function select(item, autoplay, share){
    current = item;
    markCurrent(item);
    if (item.el) {
      // scroll inside the list only, so the page (and the field) stays put
      var rows = $('rows'), top = item.el.offsetTop, h = item.el.offsetHeight;
      if (top < rows.scrollTop || top + h > rows.scrollTop + rows.clientHeight) rows.scrollTop = top - rows.clientHeight/2 + h/2;
    }
    var p = item.p;
    $('empty').hidden = true;
    $('card').hidden = false;
    $('situation').textContent = qLabel(p.q)+' '+p.t+' · '+(p.dn?ord(p.dn)+' & '+p.tg+' · ':'')+(spot(p)?'Ball at '+spot(p):'');
    var hl = headline(p);
    var yards = (p.ty==='pass' && !p.c) ? '' : ' for <span class="pb-yds">'+((p.yds>0?'+':'')+p.yds)+'</span> yds';
    var ends = [];
    if (p.td) ends.push('Touchdown'); if (p.int) ends.push('Interception'); if (p.fl) ends.push('Fumble lost');
    else if (p.fd && !p.td) ends.push('First down');
    var epa = p.epa || 0;
    $('result').innerHTML = '<b>'+esc(p.off)+'</b> '+esc(hl.text.toLowerCase())+(hl.who?' — '+esc(hl.who):'')+yards+
      (ends.length?' · <b>'+ends.join(' · ')+'</b>':'')+
      ' · <span class="'+(epa>0?'pb-epa-pos':'pb-epa-neg')+'">'+(epa>0?'+':'')+epa.toFixed(2)+' EPA</span>';
    $('desc').textContent = p.desc;
    var f = [];
    if (p.qbl) f.push({S:'Shotgun',U:'Under center',P:'Pistol'}[p.qbl]);
    if (p.bf!=null) f.push(p.bf+' in backfield');
    if (p.box) f.push('<b>'+p.box+'</b> in the box');
    if (p.rsh) f.push('<b>'+p.rsh+'</b> rushers'+(p.blz?' ('+p.blz+' blitzing)':''));
    if (p.mo) f.push('Motion'); if (p.pa) f.push('Play action'); if (p.scr) f.push('Screen'); if (p.rpo) f.push('RPO');
    if (p.nh) f.push('No huddle');
    if (p.air!=null && p.ty==='pass') f.push('<b>'+p.air+'</b> air yds');
    $('facts').innerHTML = f.map(function(x){ return '<span class="pb-fact">'+x+'</span>'; }).join('');
    $('swOff').style.background = teamColor(p.off);
    $('swDef').style.borderColor = teamColor(p.def);
    anim.load(buildScene(p));
    if (autoplay && !reduceMotion) anim.play(); else anim.seek(reduceMotion ? 1 : 0);
    if (share) writeHash();
  }

  // ---------- reconstruction ----------
  // Field coords in yards: x 0..120 (left end zone 0-10, goal lines at 10 and 110),
  // y 0..53.33 from the offense's left sideline. Offense always moves toward +x.
  var W = 53.33, HASH = {L:23.58, M:26.67, R:29.75};
  function clampX(x){ return Math.max(0.6, Math.min(119.4, x)); }
  function clampY(y){ return Math.max(1, Math.min(W-1, y)); }

  function buildScene(p){
    var los = 10 + (100 - (p.yl==null?75:p.yl));
    var by = HASH[p.hash] || HASH.M;
    var T0 = 1.0;                       // snap
    var actors = [];                    // {side, kf:[[t,x,y],...], ring}
    function actor(side, x, y){ var a={side:side,kf:[[0,x,y]]}; actors.push(a); return a; }
    function go(a, t, x, y){ a.kf.push([t, clampX(x), clampY(y)]); }
    function at(a, t){ return sample(a.kf, t); }

    // --- offense alignment (illustrative) ---
    var ol = [-2.2,-1.1,0,1.1,2.2].map(function(d){ return actor('off', los-0.7, by+d); });
    var qbDepth = {U:1.1, P:4, S:5}[p.qbl] || 5;
    var qb = actor('off', los-qbDepth, by);
    var nBack = p.bf!=null ? Math.min(p.bf,3) : 1;
    var backs = [];
    var backSpots = p.qbl==='U' ? [[los-7,by],[los-4.2,by],[los-5,by+2.5]]
                  : p.qbl==='P' ? [[los-7,by],[los-5,by-2],[los-5,by+2]]
                  : [[los-5,by+1.8],[los-5,by-1.8],[los-7,by]];
    for (var i=0;i<nBack;i++) backs.push(actor('off', backSpots[i][0], backSpots[i][1]));
    var nRec = 11 - 5 - 1 - nBack;
    var recSpots = [[los-1,4.5],[los-1,W-4.5],[los-1.2,by-8],[los-0.8,by+3.4],[los-1.2,by+8],[los-0.8,by-3.4]];
    var recs = [];
    for (i=0;i<nRec;i++) recs.push(actor('off', recSpots[i][0], clampY(recSpots[i][1])));

    // --- defense alignment (illustrative, but box + rusher counts are real when charted) ---
    var box = p.box || (p.ty==='run' ? 7 : 6);
    box = Math.max(4, Math.min(box, 10));
    var nDL = Math.min(4, box), nLB = box - nDL, nDB = 11 - box;
    var dl = [], lb = [], db = [];
    var dlY = [-3.4,-1.2,1.2,3.4];
    for (i=0;i<nDL;i++) dl.push(actor('def', los+1.1, by+dlY[i]));
    for (i=0;i<nLB;i++) lb.push(actor('def', los+4.5, by+((i-(nLB-1)/2)*3.2)));
    var dbSpots = [[los+6,recs[0]?recs[0].kf[0][2]:6],[los+6,recs[1]?recs[1].kf[0][2]:W-6],
                   [los+13,by-9],[los+13,by+9],[los+6,recs[2]?recs[2].kf[0][2]:by-8],[los+8,by+7],[los+10,by]];
    for (i=0;i<nDB;i++) db.push(actor('def', dbSpots[i][0], clampY(dbSpots[i][1])));
    var defense = dl.concat(lb, db);

    // Pre-snap motion (FTN 'is_motion'): slot man jogs toward the ball.
    if (p.mo && recs[2]) { var r2=recs[2]; go(r2, 0.25, r2.kf[0][1], r2.kf[0][2]); go(r2, T0-0.05, r2.kf[0][1]-0.3, by-5); }
    // everyone holds until the snap
    actors.forEach(function(a){ var k=a.kf[a.kf.length-1]; if (k[0] < T0) a.kf.push([T0, k[1], k[2]]); });

    var ball = [[0, los-0.3, by],[T0, los-0.3, by],[T0+0.3, qb.kf[0][1]+0.3, by]];
    var events = [];                    // {t, text, x, y, color}
    var end = T0 + 2.5;
    var gain = p.yds || 0;

    // rushers (real count when charted): DL first, then blitzing LBs/DBs
    var nRush = p.ty==='run' ? 0 : (p.rsh || 4);
    var rushers = defense.slice(0, Math.min(nRush, defense.length));
    if (p.blz) rushers.slice(nDL).forEach(function(a){ a.ring = true; });

    function olPush(t, dx){ ol.forEach(function(a){ go(a, t, a.kf[0][1]+dx, a.kf[0][2]); }); }

    if (p.ty==='run') {
      var carrier = backs[0] || qb;
      var side = p.rl==='L' ? -1 : p.rl==='R' ? 1 : 0;
      var gapOff = side * ({guard:1.6, tackle:3.3, end:5.6}[p.rg] || (side?3.3:0));
      var hole = [los-0.3, by+gapOff];
      var tHand = T0+0.55, tHole = T0+1.15;
      var ex = clampX(los + gain + (p.td ? 1 : 0));
      if (p.td) ex = Math.max(ex, 110.8);
      var ey = clampY(by + gapOff*1.5);
      var tEnd = tHole + Math.max(0.6, Math.abs(gain)*0.11);
      if (carrier !== qb) { go(qb, T0+0.5, qb.kf[0][1]-0.6, by+(side||1)*-0.6); go(qb, tEnd, qb.kf[0][1]-1.5, by); }
      go(carrier, tHand, (carrier.kf[0][1]+los)/2 - 1, (carrier.kf[0][2]+hole[1])/2);
      go(carrier, tHole, hole[0], hole[1]);
      go(carrier, tEnd, ex, ey);
      ball.push([tHand, (carrier.kf[0][1]+los)/2 - 1, (carrier.kf[0][2]+hole[1])/2],[tHole, hole[0], hole[1]],[tEnd, ex, ey]);
      olPush(T0+0.9, 1.6); ol.forEach(function(a){ go(a, tEnd, a.kf[0][1]+2, a.kf[0][2]+gapOff*0.2); });
      backs.slice(1).forEach(function(b){ go(b, tHole, los+0.5, hole[1]-side*1.5); });
      recs.forEach(function(r){ go(r, tEnd, r.kf[0][1]+5, r.kf[0][2]+(ey-r.kf[0][2])*0.25); });
      pursue(defense, carrier, tEnd, ex, ey, 0.9);
      end = tEnd + 0.4;
      events.push({t:tEnd, text: p.td?'TOUCHDOWN':(p.fl?'FUMBLE':((gain>0?'+':'')+gain)), x:ex, y:ey, kind: p.td?'good':p.fl?'bad':'neutral'});
      if (p.fl) ball.push([tEnd+0.35, ex+1.5, ey-1.5]);
    } else {
      // pass, sack, scramble share the dropback
      var drop = {U:5.5, P:2.5, S:1.2}[p.qbl] || 1.5;
      var qx = qb.kf[0][1] - drop, tSet = T0 + (p.qbl==='U'?1.0:0.6);
      go(qb, tSet, qx, by);
      ball.push([tSet, qx+0.3, by]);
      olPush(T0+0.5, -1.2);
      backs.forEach(function(b,ix){ go(b, T0+0.8, b.kf[0][1]+0.5, by+(ix%2?-1.8:1.8)); });
      var tThrow = tSet + (p.plen==='D' ? 1.3 : 0.75);

      if (p.ty==='sack') {
        var sx = clampX(los + gain), tSack = tThrow + 0.3;
        go(qb, tSack, sx, by+0.8);
        ball.push([tSack, sx, by+0.8]);
        rushers.forEach(function(a,ix){ go(a, tSack, sx+0.6+ix*0.4, by+((ix%3)-1)*1.2); });
        routes(recs, los, tSack, by);
        cover(defense.filter(function(a){return rushers.indexOf(a)<0;}), recs, tSack);
        end = tSack + 0.5;
        events.push({t:tSack, text:'SACK '+gain, x:sx, y:by, kind:'bad'});
      } else if (p.ty==='scramble') {
        var side2 = p.rl==='L' ? -1 : p.rl==='R' ? 1 : (by>W/2?-1:1);
        var tBreak = tThrow + 0.2;
        var sx2 = clampX(los + gain), sy2 = clampY(by + side2*9);
        var tEnd2 = tBreak + Math.max(0.7, Math.abs(gain)*0.11 + 0.4);
        go(qb, tBreak, qx+0.5, by + side2*3);
        go(qb, tEnd2, p.td?Math.max(sx2,110.8):sx2, sy2);
        ball.push([tBreak, qx+0.8, by+side2*3],[tEnd2, p.td?Math.max(sx2,110.8):sx2, sy2]);
        rushers.forEach(function(a){ go(a, tBreak, qx+2, by+side2*1.5); });
        routes(recs, los, tEnd2, by);
        pursue(defense.filter(function(a){return rushers.indexOf(a)<0;}), qb, tEnd2, sx2, sy2, 1.0);
        rushers.forEach(function(a){ go(a, tEnd2, sx2-2, sy2-side2*1.5); });
        end = tEnd2 + 0.4;
        events.push({t:tEnd2, text: p.td?'TOUCHDOWN':((gain>0?'+':'')+gain), x:sx2, y:sy2, kind:p.td?'good':'neutral'});
      } else {
        rushers.forEach(function(a,ix){ go(a, tThrow+0.15, qx+1.4+ix*0.3, by+((ix%4)-1.5)*1.4); });
        if (!p.pl) {
          // no target charted (throwaway / batted / spike-like)
          var tx = los + 6, ty = by > W/2 ? W+2 : -2;
          routes(recs, los, tThrow+0.9, by);
          ball.push([tThrow, qx+0.4, by],[tThrow+0.9, tx, ty]);
          cover(defense.filter(function(a){return rushers.indexOf(a)<0;}), recs, tThrow+0.9);
          end = tThrow + 1.3;
          events.push({t:tThrow+0.9, text:'THROWN AWAY', x:tx, y:clampY(ty), kind:'neutral'});
        } else {
          var lane = {L: Math.max(6, by-12), M: by, R: Math.min(W-6, by+12)}[p.pl];
          var air = p.air!=null ? p.air : (p.plen==='D'?22:6);
          var cx = clampX(los + air), cy = clampY(lane);
          var dist = Math.hypot(cx-qx, cy-by);
          var tCatch = tThrow + 0.35 + dist*0.022;
          // target = receiver lined up closest to the lane
          var target = recs.slice().sort(function(a,b){ return Math.abs(a.kf[0][2]-cy)-Math.abs(b.kf[0][2]-cy); })[0] || backs[0];
          var others = recs.filter(function(r){ return r!==target; });
          if (target) {
            var stemX = Math.min(cx, los + Math.max(3, air*0.6));
            go(target, tThrow, stemX, (target.kf[0][2]*0.4 + cy*0.6));
            go(target, tCatch, cx, cy);
          }
          routes(others, los, tCatch, by);
          ball.push([tThrow, qx+0.4, by],[tCatch, cx, cy]);
          var coverers = defense.filter(function(a){return rushers.indexOf(a)<0;});
          // the defender aligned closest to the catch point plays the ball; the rest cover
          var nearest = coverers.slice().sort(function(a,b){
            var A=a.kf[0], B=b.kf[0]; return Math.hypot(A[1]-cx,A[2]-cy)-Math.hypot(B[1]-cx,B[2]-cy); })[0];
          cover(coverers.filter(function(a){ return a!==nearest; }), others, tCatch);
          if (p.int) {
            if (nearest){ go(nearest, tCatch, cx+0.4, cy+0.3); go(nearest, tCatch+0.9, cx-6, cy+2); }
            ball.push([tCatch+0.9, cx-6, cy+2]);
            end = tCatch + 1.3;
            events.push({t:tCatch, text:'INTERCEPTED', x:cx, y:cy, kind:'bad', turn:true});
          } else if (!p.c) {
            if (nearest) go(nearest, tCatch, cx+0.9, cy+0.6);
            ball.push([tCatch+0.25, cx+1.2, cy+0.4]);
            end = tCatch + 0.8;
            events.push({t:tCatch, text:'INCOMPLETE', x:cx, y:cy, kind:'neutral'});
          } else {
            var ex2 = clampX(los + gain + (p.td?1:0)); if (p.td) ex2 = Math.max(ex2, 110.8);
            var ey2 = clampY(cy + (cy<W/2?-2:2));
            var tEnd3 = tCatch + Math.max(0.35, Math.abs(ex2-cx)*0.1);
            if (target) go(target, tEnd3, ex2, ey2);
            ball.push([tEnd3, ex2, ey2]);
            if (nearest){ go(nearest, tCatch+0.2, cx+1.5, cy+0.8); go(nearest, tEnd3, ex2+0.7, ey2+0.5); }
            pursue(coverers.filter(function(a){return a!==nearest;}), target, tEnd3, ex2, ey2, 0.6);
            end = tEnd3 + 0.4;
            events.push({t:tEnd3, text: p.td?'TOUCHDOWN':('+'+gain), x:ex2, y:ey2, kind:p.td?'good':'neutral'});
            if (p.fl) { ball.push([tEnd3+0.35, ex2+1.5, ey2-1.5]); events.push({t:tEnd3+0.2, text:'FUMBLE', x:ex2, y:ey2-3, kind:'bad'}); }
          }
        }
      }
    }
    actors.forEach(function(a){ var k=a.kf[a.kf.length-1]; if (k[0]<end) a.kf.push([end,k[1],k[2]]); a.kf.sort(function(x,y){return x[0]-y[0];}); });
    ball.sort(function(x,y){return x[0]-y[0];});
    var fdx = p.tg ? Math.min(110, los + p.tg) : null;
    return { p:p, los:los, fd:fdx, actors:actors, ball:ball, events:events, dur:end, off:p.off, def:p.def };

    function routes(list, los, t, by){
      list.forEach(function(r, ix){
        var x0=r.kf[0][1], y0=r.kf[0][2];
        var depth = [12,9,6,14,5,8][ix%6];
        var breakIn = (y0 < by ? 1 : -1) * (ix%2 ? 4 : -2);
        go(r, T0 + 0.9 + depth*0.05, los + depth, y0);
        go(r, t, los + depth + 2, y0 + breakIn);
      });
    }
    function cover(defs, recvs, t){
      defs.forEach(function(d, ix){
        var r = recvs[ix % Math.max(1,recvs.length)];
        if (!r) { go(d, t, d.kf[0][1]-1, d.kf[0][2]); return; }
        var R = at(r, t);
        go(d, t, R[0] + 1.6, R[1] + (ix%2?0.9:-0.9));
      });
    }
    function pursue(defs, target, t, x, y, spread){
      defs.forEach(function(d, ix){
        var D = d.kf[0];
        var arrive = Math.min(1, 0.55 + 0.08*ix);
        go(d, t, D[1] + (x + 1.2 - D[1])*arrive, D[2] + (y - D[2])*arrive + ((ix%3)-1)*spread);
      });
    }
  }

  function ease(u){ return u<0.5 ? 2*u*u : 1-Math.pow(-2*u+2,2)/2; }
  function sample(kf, t){
    if (t <= kf[0][0]) return [kf[0][1], kf[0][2]];
    for (var i=1;i<kf.length;i++){
      if (t <= kf[i][0]){
        var a=kf[i-1], b=kf[i], span=b[0]-a[0], u = span>0 ? ease((t-a[0])/span) : 1;
        return [a[1]+(b[1]-a[1])*u, a[2]+(b[2]-a[2])*u];
      }
    }
    var k=kf[kf.length-1]; return [k[1],k[2]];
  }

  // ---------- drawing ----------
  var cv = $('field'), ctx = cv.getContext('2d');
  var view = {x0:0, yards:120};
  function sizeCanvas(){
    var w = cv.parentNode.clientWidth || 800, dpr = window.devicePixelRatio || 1;
    view.yards = w < 700 ? 60 : 120;
    var h = Math.round(w * W / view.yards);
    cv.width = Math.round(w*dpr); cv.height = Math.round(h*dpr);
    cv.style.height = h+'px';
    ctx.setTransform(dpr,0,0,dpr,0,0);
    view.px = w / view.yards; view.w = w; view.h = h;
  }
  function camera(scene){
    if (view.yards >= 120 || !scene){ view.x0 = 0; return; }
    var xs = [scene.los-14]; scene.ball.forEach(function(b){ xs.push(b[1]); });
    var lo = Math.min.apply(null, xs), hi = Math.max.apply(null, xs) + 6;
    var mid = (lo+hi)/2;
    view.x0 = Math.max(0, Math.min(120 - view.yards, mid - view.yards/2));
  }
  function X(x){ return (x - view.x0) * view.px; }
  function Y(y){ return y * view.px; }

  function drawField(scene){
    var c = ctx, px = view.px;
    c.fillStyle = '#1f6f3a'; c.fillRect(0,0,view.w,view.h);
    for (var yd=10; yd<110; yd+=5){ if ((yd/5)%2===0){ c.fillStyle='#22783f'; c.fillRect(X(yd),0,5*px,view.h); } }
    // end zones
    c.fillStyle = scene ? shade(teamColor(scene.off), -0.35) : '#164e2b'; c.fillRect(X(0),0,10*px,view.h);
    c.fillStyle = scene ? shade(teamColor(scene.def), -0.35) : '#164e2b'; c.fillRect(X(110),0,10*px,view.h);
    if (scene){
      c.save(); c.fillStyle='rgba(255,255,255,.55)'; c.font = '700 '+Math.max(12,px*3.2)+'px Anton, Impact, sans-serif'; c.textAlign='center'; c.textBaseline='middle';
      [[5,scene.off],[115,scene.def]].forEach(function(z){ c.save(); c.translate(X(z[0]), view.h/2); c.rotate(z[0]<60?-Math.PI/2:Math.PI/2); c.fillText(z[1],0,0); c.restore(); });
      c.restore();
    }
    c.strokeStyle='rgba(255,255,255,.55)'; c.lineWidth=1;
    for (yd=10; yd<=110; yd+=5){ c.beginPath(); c.moveTo(X(yd)+.5,0); c.lineTo(X(yd)+.5,view.h); c.stroke(); }
    c.strokeStyle='rgba(255,255,255,.4)';
    for (yd=11; yd<110; yd++){ if (yd%5===0) continue; [1, HASH.L, HASH.R, W-1].forEach(function(hy){
      c.beginPath(); c.moveTo(X(yd)+.5, Y(hy)-px*0.35); c.lineTo(X(yd)+.5, Y(hy)+px*0.35); c.stroke(); }); }
    c.fillStyle='rgba(255,255,255,.6)'; c.font='700 '+Math.max(10,px*1.9)+'px "Roboto Mono", monospace'; c.textAlign='center'; c.textBaseline='middle';
    for (yd=20; yd<=100; yd+=10){ var n = yd<=60 ? yd-10 : 110-yd; c.fillText(String(n), X(yd), Y(8)); c.fillText(String(n), X(yd), Y(W-8)); }
    if (!scene) return;
    c.lineWidth = 3;
    c.strokeStyle = '#3b82f6'; c.beginPath(); c.moveTo(X(scene.los),0); c.lineTo(X(scene.los),view.h); c.stroke();
    if (scene.fd && scene.fd < 110){ c.strokeStyle = '#facc15'; c.beginPath(); c.moveTo(X(scene.fd),0); c.lineTo(X(scene.fd),view.h); c.stroke(); }
  }

  function drawScene(scene, t){
    drawField(scene);
    if (!scene) return;
    var c = ctx, r = Math.max(3.5, view.px*0.85);
    var offC = teamColor(scene.off), defC = teamColor(scene.def);
    // ball trail
    var tr = []; for (var s=0; s<=t; s+=0.05) tr.push(sample(scene.ball, s));
    c.strokeStyle='rgba(255,255,255,.5)'; c.setLineDash([4,4]); c.lineWidth=1.5; c.beginPath();
    tr.forEach(function(q,i){ if(i) c.lineTo(X(q[0]),Y(q[1])); else c.moveTo(X(q[0]),Y(q[1])); }); c.stroke(); c.setLineDash([]);
    scene.actors.forEach(function(a){
      var q = sample(a.kf, t);
      c.beginPath(); c.arc(X(q[0]), Y(q[1]), r, 0, Math.PI*2);
      if (a.side==='off'){ c.fillStyle=offC; c.fill(); c.lineWidth=1.5; c.strokeStyle='#fff'; c.stroke(); }
      else { c.fillStyle='rgba(11,11,13,.55)'; c.fill(); c.lineWidth=2.5; c.strokeStyle=defC; c.stroke();
        if (a.ring){ c.beginPath(); c.arc(X(q[0]),Y(q[1]), r+3.5, 0, Math.PI*2); c.lineWidth=1.5; c.strokeStyle='#fff'; c.stroke(); } }
    });
    var b = sample(scene.ball, t);
    var turned = scene.events.some(function(e){ return e.turn && t>=e.t; });
    c.save(); c.translate(X(b[0]), Y(b[1])); c.rotate(-0.35);
    c.beginPath(); c.ellipse(0,0, r*0.95, r*0.6, 0, 0, Math.PI*2);
    c.fillStyle = turned ? defC : '#8b4513'; c.fill(); c.lineWidth=1.5; c.strokeStyle='#fff'; c.stroke(); c.restore();
    scene.events.forEach(function(e){
      if (t < e.t) return;
      var label = e.text, fs = Math.max(12, view.px*2.1);
      c.font = '400 '+fs+'px Anton, Impact, sans-serif'; c.textAlign='center'; c.textBaseline='bottom';
      var w = c.measureText(label).width + 14, lx = Math.max(w/2+4, Math.min(view.w-w/2-4, X(e.x))), ly = Math.max(fs+12, Y(e.y)-r-6);
      c.fillStyle = e.kind==='good' ? 'rgba(22,101,52,.95)' : e.kind==='bad' ? 'rgba(153,27,27,.95)' : 'rgba(11,11,13,.85)';
      roundRect(c, lx-w/2, ly-fs-6, w, fs+8, 5); c.fill();
      c.fillStyle='#fff'; c.fillText(label, lx, ly);
    });
  }
  function roundRect(c,x,y,w,h,r){ c.beginPath(); c.moveTo(x+r,y); c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r); c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath(); }
  function shade(hex, f){
    var n = parseInt(hex.slice(1),16), r=n>>16, g=(n>>8)&255, b=n&255;
    function m(v){ return Math.round(f<0 ? v*(1+f) : v+(255-v)*f); }
    return 'rgb('+m(r)+','+m(g)+','+m(b)+')';
  }

  // ---------- playback ----------
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var anim = {
    scene:null, t:0, playing:false, last:0,
    load:function(s){ this.scene=s; this.t=0; this.stop(); camera(s); this.draw(); },
    play:function(){ if(!this.scene) return; if (this.t >= this.scene.dur) this.t = 0; this.playing=true; this.last=performance.now(); $('playBtn').textContent='❚❚ Pause'; requestAnimationFrame(tick); },
    stop:function(){ this.playing=false; $('playBtn').textContent='▶ Play'; },
    seek:function(u){ if(!this.scene) return; this.t = u*this.scene.dur; this.draw(); },
    draw:function(){ drawScene(this.scene, this.t); if (this.scene) $('scrub').value = Math.round(1000*this.t/this.scene.dur); }
  };
  function tick(now){
    if (!anim.playing) return;
    var dt = (now - anim.last)/1000; anim.last = now;
    anim.t = Math.min(anim.scene.dur, anim.t + dt * +$('speed').value);
    anim.draw();
    if (anim.t >= anim.scene.dur) { anim.stop(); return; }
    requestAnimationFrame(tick);
  }
  $('playBtn').onclick = function(){ anim.playing ? anim.stop() : anim.play(); };
  $('restartBtn').onclick = function(){ anim.t = 0; anim.draw(); anim.play(); };
  $('scrub').oninput = function(){ anim.stop(); anim.seek(this.value/1000); };

  // ---------- keyboard ----------
  // Only while focus is inside the play browser, so the homepage scrolls normally.
  document.addEventListener('keydown', function(e){
    if (!root.contains(document.activeElement)) return;
    var tag = (e.target.tagName||'').toLowerCase();
    if (tag==='input' || tag==='select' || tag==='textarea') return;
    if (e.key===' ' ){ e.preventDefault(); if (current) (anim.playing ? anim.stop() : anim.play()); }
    if (e.key==='ArrowDown' || e.key==='ArrowUp'){
      if (!visible.length) return;
      e.preventDefault();
      var i = current ? visible.indexOf(visible.filter(function(v){return v.g.id===current.g.id && v.p.id===current.p.id;})[0]) : -1;
      i = e.key==='ArrowDown' ? Math.min(visible.length-1, i+1) : Math.max(0, i-1);
      select(visible[i], true, true); visible[i].el && visible[i].el.focus();
    }
  });

  // ---------- URL hash (shareable / on-air links) ----------
  // Format: #play=<game_id>.<play_id>.<team>.<side>  (only written when a play is picked,
  // so the homepage's own #live / #hosts anchors keep working)
  var pendingPlay = null;
  function hashPlay(){
    var m = /^#play=([A-Za-z0-9_]+)\.(\d+)\.([A-Z]{2,3})\.(off|def|all)$/.exec(location.hash);
    return m ? { g:m[1], p:+m[2], t:m[3], s:m[4] } : null;
  }
  function readHash(){
    var h = hashPlay(); if (!h) return;
    if (TEAM[h.t]) state.team = h.t;
    state.side = h.s; state.game = h.g;
    pendingPlay = { g:h.g, p:h.p };
  }
  function writeHash(){
    if (!current) return;
    history.replaceState(null, '', location.pathname + location.search +
      '#play=' + current.g.id + '.' + current.p.id + '.' + state.team + '.' + state.side);
  }

  // ---------- wiring ----------
  function syncSeg(){ Array.prototype.forEach.call($('side').children, function(b){ b.setAttribute('aria-pressed', b.dataset.v===state.side?'true':'false'); }); }
  function wire(){
    chips($('fq'), QUARTERS, 'q'); chips($('fty'), TYPES, 'ty'); chips($('fdn'), DOWNS, 'dn');
    chips($('ftag'), TAGS.map(function(t){return [t[0],t[1]];}), 'tag');
    $('team').onchange = function(){ state.team=this.value; state.game='all'; current=null; buildGameSelect(); refresh(); };
    $('game').onchange = function(){ state.game=this.value; current=null; refresh(); };
    $('clock').onchange = function(){ state.clock=this.value; refresh(); };
    Array.prototype.forEach.call($('side').children, function(b){ b.onclick=function(){ state.side=b.dataset.v; syncSeg(); refresh(); }; });
    var deb; $('search').oninput = function(){ var v=this.value; clearTimeout(deb); deb=setTimeout(function(){ state.search=v.trim(); refresh(); }, 180); };
    $('reset').onclick = function(){
      state.q={}; state.ty={}; state.dn={}; state.tag={}; state.clock='any'; state.search='';
      $('clock').value='any'; $('search').value='';
      chips($('fq'), QUARTERS, 'q'); chips($('fty'), TYPES, 'ty'); chips($('fdn'), DOWNS, 'dn');
      chips($('ftag'), TAGS.map(function(t){return [t[0],t[1]];}), 'tag');
      refresh();
    };
    window.addEventListener('resize', function(){ if (root.hidden) return; sizeCanvas(); camera(anim.scene); anim.draw(); });
  }

  // ---------- tabs: Real plays / Draw board ----------
  var tabReal = document.getElementById('pb-tab-real'), tabDraw = document.getElementById('pb-tab-draw');
  var drawPanel = document.getElementById('pb-draw');
  function showTab(real){
    tabReal.setAttribute('aria-selected', real); tabDraw.setAttribute('aria-selected', !real);
    root.hidden = !real; drawPanel.hidden = real;
    if (real){ sizeCanvas(); camera(anim.scene); anim.draw(); start(); }
    else { anim.stop(); window.dispatchEvent(new Event('resize')); } // draw board re-measures its canvas on resize
  }
  if (tabReal && tabDraw && drawPanel){
    tabReal.onclick = function(){ showTab(true); };
    tabDraw.onclick = function(){ showTab(false); };
  }

  // ---------- lazy start: fetch nothing until the section is near the viewport ----------
  var started = false;
  function start(){
    if (started) return; started = true;
    loadIndex().then(function(idx){
    index = idx;
    if (index.teams.indexOf(state.team) < 0) state.team = index.teams[0];
    $('meta').textContent = index.season+' season · '+index.games.length+' games · '+index.plays.toLocaleString()+' plays · updated '+index.builtAt.slice(0,10);
    buildTeamSelect(); buildGameSelect(); syncSeg(); wire(); refresh();
  }).catch(function(err){
    $('meta').textContent = 'Play data failed to load.';
    $('rows').innerHTML = '<div class="pb-none">Play data could not be loaded ('+esc(err.message)+'). Try reloading the page.</div>';
  });
  }

  readHash();
  if (narrow.matches) $('filtersBox').removeAttribute('open');
  sizeCanvas(); drawScene(null, 0);
  if (pendingPlay){
    // shared play link: open straight to it
    start();
    var sec = document.getElementById('playbook'); if (sec) sec.scrollIntoView();
  } else if ('IntersectionObserver' in window){
    var io = new IntersectionObserver(function(es){
      if (es.some(function(e){ return e.isIntersecting; })){ io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(root);
  } else { start(); }
})();

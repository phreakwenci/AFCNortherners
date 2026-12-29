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
  // Broadcast mode: index.html?overlay=1#play=...  (&info=1 adds the play card, &bar=1 the playback bar,
  // &autoplay=0 loads paused). The classes are set by a tiny inline script in <head> so nothing flashes.
  var PARAMS = new URLSearchParams(location.search);
  var OVERLAY = document.documentElement.classList.contains('pb-overlay');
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
    sel.appendChild(g1); if (g2.children.length) sel.appendChild(g2);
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
    if (pendingPlay){
      var pp = pendingPlay; pendingPlay = null;
      var hit = visible.filter(function(v){ return v.g.id===pp.g && v.p.id===pp.p; })[0];
      if (hit){ select(hit, pp.auto, false); return; }
    }
    if (keep) markCurrent(keep);
  }
  function esc(s){ return String(s||'').replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); }

  function markCurrent(item){
    visible.forEach(function(v){ if (v.el) v.el.removeAttribute('aria-current'); });
    if (item && item.el){ item.el.setAttribute('aria-current','true'); }
  }

  // ---------- selection + card ----------
  function select(item, autoplay, share){
    current = item;
    ink.draft = null; ink.items = ink.store[inkKey()] || (ink.store[inkKey()] = []);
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
    if (p.td) ends.push(p.dtd ? 'Defensive touchdown' : 'Touchdown'); if (p.int) ends.push('Interception'); if (p.fl) ends.push('Fumble lost');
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
    loadScene();
    if (autoplay && !reduceMotion) anim.play(); else anim.seek(reduceMotion ? 1 : 0);
    if (share) writeHash();
  }

  // ---------- real players: "in this play" strip + profile panel ----------
  // Only players the play data names get a number and a profile. Everyone else on the field is a
  // formation placeholder, so there is nothing true to say about them.
  var castEl = document.createElement('div');
  castEl.className = 'pb-cast'; castEl.id = 'pb-cast'; castEl.hidden = true;
  var factsEl = $('facts'); if (factsEl && factsEl.parentNode) factsEl.parentNode.insertBefore(castEl, factsEl);
  function whoLabel(w){ return (w[1] != null ? '#'+w[1]+' ' : '') + w[0]; }
  function renderCast(scene){
    var cast = (scene && scene.cast) || [];
    castEl.innerHTML = '';
    castEl.hidden = !cast.length || OVERLAY;
    if (castEl.hidden) return;
    var lab = document.createElement('span'); lab.className = 'pb-cast-label'; lab.textContent = 'In this play'; castEl.appendChild(lab);
    cast.forEach(function(c){
      var w = scene.who[c.id]; if (!w) return;
      var b = document.createElement('button'); b.type = 'button'; b.className = 'pb-cast-chip';
      b.style.setProperty('--tc', teamColor(w[2] || (c.side==='off' ? scene.off : scene.def)));
      b.innerHTML = '<span class="pb-cast-no">'+(w[1] != null ? esc(w[1]) : '·')+'</span>'+esc(w[0])+(w[3] ? ' <i>'+esc(w[3])+'</i>' : '');
      b.title = 'Open '+w[0]+'’s season and game log';
      b.onclick = function(){ openProfile(c.id, b); };
      castEl.appendChild(b);
    });
  }

  var pcache = {}, profEl = null, profBack = null;
  function loadTeamPlayers(team){
    if (!pcache[team]) pcache[team] = fetch('data/players/'+SEASON+'/'+team+'.json').then(function(r){
      if (!r.ok) throw new Error('players '+r.status); return r.json();
    }).catch(function(e){ delete pcache[team]; throw e; });
    return pcache[team];
  }
  function sum(rows, k){ var n = 0; rows.forEach(function(r){ n += r[k] || 0; }); return n; }
  function f1(n){ return (Math.round(n*10)/10).toFixed(1).replace(/\.0$/, '.0'); }
  function avg(a, b){ return b ? f1(a/b) : '–'; }
  var CATS = [
    {t:'Passing', any:['pa'], cols:[['C/A',function(s){ return (s.pc||0)+'/'+(s.pa||0); }],['Yds','py'],['TD','pt'],['INT','pi'],['Sacked','ps']]},
    {t:'Rushing', any:['ra'], cols:[['Att','ra'],['Yds','ruy'],['Avg',function(s){ return avg(s.ruy||0, s.ra||0); }],['TD','rut']]},
    {t:'Receiving', any:['tgt','rec'], cols:[['Tgt','tgt'],['Rec','rec'],['Yds','rcy'],['Avg',function(s){ return avg(s.rcy||0, s.rec||0); }],['TD','rct']]},
    {t:'Defense', any:['ts','ta','sk','tfl','qbh','int','pd','ff','fr','dtd'],
     cols:[['Tkl',function(s){ return (s.ts||0)+(s.ta||0); }],['Solo','ts'],['Ast','ta'],['Sacks',function(s){ return s.sk ? f1(s.sk) : 0; }],['TFL','tfl'],['QB hits','qbh'],['INT','int'],['PD','pd'],['FF','ff'],['FR','fr'],['TD','dtd']]}
  ];
  function cell(s, c){ var v = typeof c[1] === 'function' ? c[1](s) : (s[c[1]] || 0); return '<td>'+v+'</td>'; }
  function profileHTML(rec, w, team){
    var rows = rec.g || [], out = '';
    CATS.forEach(function(cat){
      var mine = rows.filter(function(r){ return cat.any.some(function(k){ return r[k]; }); });
      if (!mine.length) return;
      var tot = {}; mine.forEach(function(r){ for (var k in r){ if (typeof r[k] === 'number') tot[k] = (tot[k]||0) + r[k]; } });
      out += '<h4>'+cat.t+'</h4><div class="pb-prof-scroll"><table><thead><tr><th>Game</th>'+cat.cols.map(function(c){ return '<th>'+c[0]+'</th>'; }).join('')+'</tr></thead><tbody>'+
        '<tr class="pb-prof-tot"><td>Season ('+mine.length+' g)</td>'+cat.cols.map(function(c){ return cell(tot, c); }).join('')+'</tr>'+
        mine.map(function(r){ return '<tr><td>Wk '+r.w+' '+(r.h?'vs':'@')+' '+esc(r.opp)+'</td>'+cat.cols.map(function(c){ return cell(r, c); }).join('')+'</tr>'; }).join('')+
        '</tbody></table></div>';
    });
    var fl = sum(rows, 'fl');
    if (fl) out += '<p class="pb-prof-note">Fumbles lost: <b>'+fl+'</b></p>';
    return out || '<p class="pb-prof-note">No run or pass-play stats recorded for this player yet.</p>';
  }
  function closeProfile(){
    if (!profEl || profEl.hidden) return;
    profEl.hidden = true;
    if (profBack && profBack.focus){ try { profBack.focus(); } catch (x) {} }
    profBack = null;
  }
  var profReq = null;
  function openProfile(id, from){
    var w = current && current.g.who && current.g.who[id]; if (!w) return;
    if (!profEl){
      profEl = document.createElement('div'); profEl.className = 'pb-prof'; profEl.id = 'pb-prof'; profEl.hidden = true;
      profEl.setAttribute('role', 'dialog'); profEl.setAttribute('aria-modal', 'true'); profEl.setAttribute('aria-labelledby', 'pb-prof-title');
      profEl.innerHTML = '<div class="pb-prof-card"><button type="button" class="pb-prof-x" aria-label="Close player profile">×</button><div class="pb-prof-head"></div><div class="pb-prof-body"></div></div>';
      document.body.appendChild(profEl);   // on <body>, so no ancestor can trap it under the site header
      profEl.addEventListener('click', function(e){ if (e.target === profEl) closeProfile(); });
      profEl.querySelector('.pb-prof-x').onclick = closeProfile;
      document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && profEl && !profEl.hidden){ e.stopPropagation(); closeProfile(); } }, true);
    }
    var team = w[2] || (current.p.off), head = profEl.querySelector('.pb-prof-head'), body = profEl.querySelector('.pb-prof-body');
    head.style.setProperty('--tc', teamColor(team));
    head.innerHTML = '<span class="pb-prof-no">'+(w[1] != null ? esc(w[1]) : '·')+'</span><div><div class="pb-prof-name" id="pb-prof-title">'+esc(w[0])+'</div>'+
      '<div class="pb-prof-sub">'+esc(teamName(team))+(w[3] ? ' · '+esc(w[3]) : '')+' · '+SEASON+' season</div></div>';
    body.innerHTML = '<p class="pb-prof-note">Loading…</p>';
    profBack = from || null;
    profEl.hidden = false;
    profEl.querySelector('.pb-prof-x').focus();
    var req = profReq = {};              // a slow answer for a player who's since been closed must not fill this card
    loadTeamPlayers(team).then(function(d){
      if (req !== profReq) return;
      var rec = d.players && d.players[id];
      if (rec && rec.n){ var nm = head.querySelector('.pb-prof-name'); if (nm) nm.textContent = rec.n; }
      body.innerHTML = (rec ? profileHTML(rec, w, team) : '<p class="pb-prof-note">No run or pass-play stats recorded for this player yet.</p>') +
        '<p class="pb-prof-foot">Built from the run and pass plays in this Playbook (no special teams), so tackle counts can run a little under the official box score.</p>';
    }).catch(function(){
      if (req !== profReq) return;
      body.innerHTML = '<p class="pb-prof-note">Season stats show up after the next data refresh.</p>';
    });
  }

  // ---------- defense sandbox UI ----------
  var simKey = '';
  function loadScene(){
    var scene = buildScene(current.p, simKey, current.g && current.g.who);
    anim.load(scene);
    renderSim(scene);
    renderCast(scene);
  }
  function renderSim(scene){
    var p = current.p, avail = simAvailable(p), dsel = $('def'), badge = $('badge'), box = $('sim');
    var tb = $('toboard'); if (tb) tb.hidden = !window.PlaybookBoard;
    $('share').hidden = false;
    dsel.disabled = !avail;
    dsel.title = avail ? 'Swap in a different defense' : 'No defense options for this play';
    dsel.value = simKey;
    if (scene.sim){
      badge.textContent = 'SIMULATION · ' + scene.sim.name.toUpperCase();
      badge.classList.add('pb-badge-sim');
      box.hidden = false;
      box.innerHTML = '<div class="pb-simhead"><span class="pb-simtag">SIMULATION</span>'+esc(scene.sim.name)+
        ' vs this play: <b class="pb-v-'+scene.sim.kind+'">'+scene.sim.verdict+'</b></div>'+
        '<ul>'+scene.sim.lines.map(function(l){ return '<li>'+l+'</li>'; }).join('')+'</ul>'+
        '<div class="pb-simnote">Rules-based what-if: the real play\'s offense against a different defense. Not a prediction of what would have happened.</div>';
    } else {
      badge.textContent = 'RECONSTRUCTION';
      badge.classList.remove('pb-badge-sim');
      if (simKey && !avail){
        box.hidden = false;
        box.innerHTML = '<div class="pb-simnote">There is no what-if for this kind of play, so it is shown as it happened.</div>';
      } else box.hidden = true;
    }
  }
  function setDefense(key){
    simKey = key || '';
    if (!current) { $('def').value = simKey; return; }
    loadScene();
    if (!reduceMotion) anim.play(); else anim.seek(1);
    writeHash();
  }
  function track(name, data){ if (window.afcTrack) window.afcTrack(name, data); }
  $('def').onchange = function(){ setDefense(this.value); track('playbook_defense', { defense: this.value || 'as_played' }); };

  // ---------- hand-off to the Draw board ----------
  function boardLabel(){
    var p = current.p, hl = headline(p);
    var who = p.rec ? (p.qb ? p.qb+' to '+p.rec : p.rec) : (hl.who || '');
    return (p.off+' '+hl.text.toLowerCase()+(who?' - '+who:'')+' ('+qLabel(p.q)+' '+p.t+', '+(p.dn?ord(p.dn)+' & '+p.tg:'')+')'+
            (simKey && PRESETS[simKey] && anim.scene && anim.scene.sim ? ' vs '+PRESETS[simKey].name : '')).replace(/\s+\)/g,')');
  }
  $('toboard').onclick = function(){
    if (!current || !anim.scene || !window.PlaybookBoard) return;
    showTab(false);                                   // the board must be visible so it can measure itself
    window.PlaybookBoard.load(anim.scene.diagram);
    var nm = document.getElementById('play-name'); if (nm) nm.value = boardLabel();
    var sec = document.getElementById('pb-draw'); if (sec) sec.scrollIntoView({block:'start', behavior: reduceMotion ? 'auto' : 'smooth'});
  };

  // ---------- defense sandbox presets (SIMULATION) ----------
  // Rules-based what-ifs, not predictions. Landmarks are yards past the line of
  // scrimmage (x) and absolute field width (y). lag = man defender reaction time.
  var PRESETS = {
    c0:{name:'Cover 0 blitz', rush:6, man:true, press:1.2, lag:0.40, extraRush:true, box:8,
        deep:function(){ return []; }},
    c1:{name:'Cover 1 man-free', rush:5, man:true, press:1.2, lag:0.30, box:8, deepHalf:13,
        deep:function(l,b){ return [[l+15,b]]; }},
    m2:{name:'2-Man', rush:4, man:true, press:1.6, lag:0.24, box:6, deepHalf:13.3,
        deep:function(l){ return [[l+16,W*0.27],[l+16,W*0.73]]; }},
    c2:{name:'Cover 2 zone', rush:4, box:6, deepHalf:13.3,
        deep:function(l){ return [[l+16,W*0.27],[l+16,W*0.73]]; },
        under:function(l,b){ return [[l+5,7],[l+5,W-7],[l+8,b-9],[l+8,b+9],[l+9,b]]; }},
    c3:{name:'Cover 3 zone', rush:4, box:7, deepHalf:8.9,
        deep:function(l){ return [[l+17,W/6],[l+18,W/2],[l+17,W*5/6]]; },
        under:function(l,b){ return [[l+6,9],[l+6,W-9],[l+8,b-5],[l+8,b+5]]; }},
    c4:{name:'Cover 4 quarters', rush:4, box:7, deepHalf:6.7,
        deep:function(l){ return [[l+14,W*0.12],[l+15,W*0.38],[l+15,W*0.62],[l+14,W*0.88]]; },
        under:function(l,b){ return [[l+5,10],[l+5,W-10],[l+8,b]]; }}
  };
  var PRESET_ORDER = ['c0','c1','m2','c2','c3','c4'];
  // every play type has a what-if: runs (box count), targeted passes (separation), and plays where
  // the ball never went to a receiver: sacks, scrambles and throwaways (simKeep)
  // Scramble what-ifs: seconds before a defender comes off his job, and closing speed in yd/s.
  // Set by hand so man gives up more than zone and no coverage always wins (checked on all 2026 scrambles).
  // Sack what-ifs: the same number of rushers does not repeat a sack by itself. Real sack rate per dropback
  // by rushers sent, all 2026 games through Week 16 (nflverse participation data).
  var SACKRATE = {4:6, 5:8, 6:10};
  var MANREACT = 1.3, ZONEREACT = 1.0, CHASE = 6;
  function simAvailable(p){ return p.ty==='run' || p.ty==='pass' || p.ty==='sack' || p.ty==='scramble'; }

  // ---------- reconstruction ----------
  // Field coords in yards: x 0..120 (left end zone 0-10, goal lines at 10 and 110),
  // y 0..53.33 from the offense's left sideline. Offense always moves toward +x.
  var W = 53.33, HASH = {L:23.58, M:26.67, R:29.75};
  function clampX(x){ return Math.max(0.6, Math.min(119.4, x)); }
  function clampY(y){ return Math.max(1, Math.min(W-1, y)); }

  function buildScene(p, simKey, who){
    who = who || {};
    var los = 10 + (100 - (p.yl==null?75:p.yl));
    var by = HASH[p.hash] || HASH.M;
    var T0 = 1.0;                       // snap
    var actors = [];                    // {side, kf:[[t,x,y],...], ring}
    function actor(side, x, y){ var a={side:side,kf:[[0,x,y]]}; actors.push(a); return a; }
    function go(a, t, x, y){ a.kf.push([t, clampX(x), clampY(y)]); }
    function at(a, t){ return sample(a.kf, t); }
    // set a keyframe, replacing one that already sits at the same time
    // tHold: stay where he is until then, so a late move never starts back at the snap
    function put(a, t, x, y, tHold){
      var k = a.kf[a.kf.length-1];
      if (tHold != null && k[0] < tHold - 1e-6 && tHold < t - 1e-6){ go(a, tHold, k[1], k[2]); k = a.kf[a.kf.length-1]; }
      if (Math.abs(k[0]-t) < 1e-6){ k[1] = clampX(x); k[2] = clampY(y); } else go(a, t, x, y);
    }

    // ---- real players ----
    // A circle gets a jersey number only when the play data names who it is (QB, target, ball
    // carrier, interceptor, tackler, sacker...). Everyone else stays an unnumbered placeholder.
    function known(id){ return id && who[id] ? id : null; }
    function tag(a, id){ if (a && known(id) && !a.pid) a.pid = id; return a; }
    function wname(id){ var w = who[id]; return w ? ((w[1]!=null ? '#'+w[1]+' ' : '') + w[0]) : ''; }
    // run toward (x,y) from tFrom, getting only as far as a real player could by tTo
    function runToward(a, tFrom, tTo, x, y, v){
      var A = at(a, tFrom), dx = x - A[0], dy = y - A[1], d = Math.hypot(dx, dy), f = d > 0 ? Math.min(1, (v || 8)*(tTo - tFrom)/d) : 1;
      put(a, tTo, A[0] + dx*f, A[1] + dy*f, tFrom);
    }
    function untagged(list){ return list.filter(function(a){ return !a.pid; }); }
    function nearestTo(list, x, y, t){
      var best = null, bd = 1e9;
      untagged(list).forEach(function(a){ var q = at(a, t), d = Math.hypot(q[0]-x, q[1]-y); if (d < bd){ bd = d; best = a; } });
      return best;
    }
    // Names who made the stop, and walks that circle to the ball carrier. Tackles by the QB or the
    // target reuse their own circle; anyone else takes the nearest placeholder on the right team.
    // Named players who must be at a spot at a moment (tacklers, pass breakups). They're matched to a
    // circle AFTER the speed governor runs, picking whoever could really get there, so nobody teleports.
    var wants = [];
    function tackle(tEnd, x, y){
      var names = [], ids = (p.tk || []).filter(known).slice(0, 2);
      ids.forEach(function(id, ix){
        var a = actors.filter(function(q){ return q.pid === id; })[0], spot = [x + 1.7, y + (ix ? 2.4 : 0.9)];
        if (a) put(a, tEnd, spot[0], spot[1], Math.max(T0, tEnd - 1.0));
        else wants.push({id:id, t:tEnd, x:spot[0], y:spot[1], pool: who[id][2] === p.off ? ol.concat(qb, backs, recs) : defense});
        names.push(wname(id));
      });
      return names;
    }
    function stopSub(tEnd, x, y){
      if (p.td && !p.dtd) return known(p.tdp) ? 'TD · ' + wname(p.tdp) : '';
      var n = tackle(tEnd, x, y);
      return n.length ? 'TACKLE · ' + n.join(', ') : '';
    }
    // The ball comes loose and the defense has it: recovery, then the return (or the score).
    function fumbleTail(tAt, x, y){
      var fx = clampX(x + 1.5), fy = clampY(y - 1.5), tRec = tAt + 0.55;
      ball.push([tAt + 0.35, fx, fy]);
      var fry = p.fry || 0, exF = p.dtd ? 8.8 : clampX(fx - fry);
      var eyF = p.dtd ? clampY(fy + (W/2 - fy)*0.6) : fry ? clampY(fy + (W/2 - fy)*0.2) : fy;
      var tFin = tRec + Math.max(fry || p.dtd ? 0.5 : 0.2, Math.hypot(fx - exF, fy - eyF)/8.5);
      // the man who scoops it is chosen after the speed governor, like a tackler
      wants.push({id: known((p.fr || [])[0]), t: tRec, x: fx, y: fy, pool: defense, then: [[tFin, exF, eyF]], lead: 1.2});
      ball.push([tRec, fx, fy],[tFin, exF, eyF]);
      var who1 = known((p.fr || [])[0]), ff = known((p.ff || [])[0]);
      events.push({t:tFin, text: p.dtd ? 'FUMBLE-SIX' : (fry ? 'RETURN +'+fry : 'RECOVERED'), x:exF, y:eyF, kind:'bad', turn:true,
                   sub: (who1 ? 'REC · ' + wname(who1) : '') + (ff && ff !== who1 ? (who1 ? ' · ' : '') + 'FORCED · ' + wname(ff) : '')});
      end = Math.max(end, tFin + 0.7);
    }

    // --- offense alignment (illustrative) ---
    var ol = [-2.2,-1.1,0,1.1,2.2].map(function(d){ return actor('off', los-0.7, by+d); });
    var qbDepth = {U:1.1, P:4, S:5}[p.qbl] || 5;
    var qb = actor('off', los-qbDepth, by); qb.anchor = true;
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

    // --- defense alignment ---
    // As played: illustrative spots, but box + rusher counts are real when charted.
    // Simulation: alignment comes from the chosen coverage preset instead.
    var S = (simKey && PRESETS[simKey] && simAvailable(p)) ? PRESETS[simKey] : null;
    var dlY = [-3.4,-1.2,1.2,3.4];
    var defense = [], rushers = [], roles = [], nDL = 4, simInfo = null;
    if (!S) {
      var box = p.box || (p.ty==='run' ? 7 : 6);
      box = Math.max(4, Math.min(box, 10));
      nDL = Math.min(4, box);
      var nLB = box - nDL, nDB = 11 - box;
      var dl = [], lb = [], db = [];
      for (i=0;i<nDL;i++) dl.push(actor('def', los+1.1, by+dlY[i]));
      for (i=0;i<nLB;i++) lb.push(actor('def', los+4.5, by+((i-(nLB-1)/2)*3.2)));
      var dbSpots = [[los+6,recs[0]?recs[0].kf[0][2]:6],[los+6,recs[1]?recs[1].kf[0][2]:W-6],
                     [los+13,by-9],[los+13,by+9],[los+6,recs[2]?recs[2].kf[0][2]:by-8],[los+8,by+7],[los+10,by]];
      for (i=0;i<nDB;i++) db.push(actor('def', dbSpots[i][0], clampY(dbSpots[i][1])));
      defense = dl.concat(lb, db);
      var nRush = p.ty==='run' ? 0 : (p.rsh || 4);
      rushers = defense.slice(0, Math.min(nRush, defense.length));
      if (p.blz) rushers.slice(nDL).forEach(function(a){ a.ring = true; });
    } else {
      roles = alignSim(S);
      defense = roles.map(function(r){ return r.a; });
      rushers = roles.filter(function(r){ return r.kind==='rush'; }).map(function(r){ return r.a; });
    }

    // Pre-snap motion (FTN 'is_motion'): slot man jogs toward the ball.
    if (p.mo && recs[2]) { var r2=recs[2]; go(r2, 0.25, r2.kf[0][1], r2.kf[0][2]); go(r2, T0-0.05, r2.kf[0][1]-0.3, by-5); }
    // everyone holds until the snap
    actors.forEach(function(a){ var k=a.kf[a.kf.length-1]; if (k[0] < T0) a.kf.push([T0, k[1], k[2]]); });

    var ball = [[0, los-0.3, by],[T0, los-0.3, by],[T0+0.3, qb.kf[0][1]+0.3, by]];
    var events = [];                    // {t, text, x, y, kind, sub?, turn?}
    var end = T0 + 2.5;
    var gain = p.yds || 0;


    function olPush(t, dx){ ol.forEach(function(a){ go(a, t, a.kf[0][1]+dx, a.kf[0][2]); }); }

    if (p.ty==='run') {
      var carrier = backs[0] || qb;
      tag(carrier, p.ui); carrier.anchor = true;
      var side = p.rl==='L' ? -1 : p.rl==='R' ? 1 : 0;
      var gapOff = side * ({guard:1.6, tackle:3.3, end:5.6}[p.rg] || (side?3.3:0));
      var hole = [los-0.3, by+gapOff];
      var tHand = T0+0.55, tHole = T0+1.15;
      var offTD = p.td && !p.dtd;           // a defensive score is not the runner's touchdown
      var ex = clampX(los + gain + (offTD ? 1 : 0));
      if (offTD) ex = Math.max(ex, 110.8);
      var ey = clampY(by + gapOff*1.5);
      var tEnd = tHole + Math.max(0.6, Math.abs(gain)*0.11);
      if (carrier !== qb) { go(qb, T0+0.5, qb.kf[0][1]-0.6, by+(side||1)*-0.6); go(qb, tEnd, qb.kf[0][1]-1.5, by); }
      go(carrier, tHand, (carrier.kf[0][1]+los)/2 - 1, (carrier.kf[0][2]+hole[1])/2);
      go(carrier, tHole, hole[0], hole[1]);
      ball.push([tHand, (carrier.kf[0][1]+los)/2 - 1, (carrier.kf[0][2]+hole[1])/2],[tHole, hole[0], hole[1]]);
      olPush(T0+0.9, 1.6);
      backs.slice(1).forEach(function(b){ go(b, tHole, los+0.5, hole[1]-side*1.5); });
      var rm = S ? runMath(gapOff) : null;
      if (rm && rm.unblocked > 0) {
        // SIMULATION: the extra box defender is unblocked and fills the hole
        var stopX = clampX(los + Math.min(gain, 1)), stopY = hole[1], tStop = tHole + 0.35;
        go(carrier, tStop, stopX, stopY); ball.push([tStop, stopX, stopY]);
        rm.free.forEach(function(d, ix){ go(d, tHole, hole[0]+1.4, hole[1]+(ix?1.3:0)); go(d, tStop, stopX+0.8, stopY+(ix?1.1:0.3)); });
        ol.forEach(function(a){ go(a, tStop, a.kf[0][1]+1.8, a.kf[0][2]+gapOff*0.2); });
        recs.forEach(function(r){ go(r, tStop, r.kf[0][1]+3, r.kf[0][2]); });
        pursue(defense.filter(function(d){ return rm.free.indexOf(d)<0; }), carrier, tStop+0.4, stopX, stopY, 0.9);
        end = tStop + 0.9;
        events.push({t:tStop, text:'STOPPED', x:stopX, y:stopY, kind:'bad'});
      } else {
        go(carrier, tEnd, ex, ey); ball.push([tEnd, ex, ey]);
        ol.forEach(function(a){ go(a, tEnd, a.kf[0][1]+2, a.kf[0][2]+gapOff*0.2); });
        recs.forEach(function(r){ go(r, tEnd, r.kf[0][1]+5, r.kf[0][2]+(ey-r.kf[0][2])*0.25); });
        pursue(defense, carrier, tEnd, ex, ey, 0.9);
        end = tEnd + 0.4;
        events.push({t:tEnd, text: p.td&&!p.dtd?'TOUCHDOWN':(p.fl?'FUMBLE':((gain>0?'+':'')+gain)), x:ex, y:ey, kind: p.td&&!p.dtd?'good':p.fl?'bad':'neutral', sub: stopSub(tEnd, ex, ey)});
        if (p.fl) fumbleTail(tEnd, ex, ey);
      }
      if (rm) simInfo = runVerdict(rm);
    } else {
      // pass, sack, scramble share the dropback
      var drop = {U:5.5, P:2.5, S:1.2}[p.qbl] || 1.5;
      var qx = qb.kf[0][1] - drop, tSet = T0 + (p.qbl==='U'?1.0:0.6);
      go(qb, tSet, qx, by);
      ball.push([tSet, qx+0.3, by]);
      olPush(T0+0.5, -1.2);
      backs.forEach(function(b,ix){ go(b, T0+0.8, b.kf[0][1]+0.5, by+(ix%2?-1.8:1.8)); });
      var tThrow = tSet + (p.plen==='D' ? 1.3 : 0.75);
      if (p.ty==='pass' && p.pl) {
        // catch geometry comes first so the throw can wait for the receiver to get there
        var lane = {L: Math.max(6, by-12), M: by, R: Math.min(W-6, by+12)}[p.pl];
        var air = p.air!=null ? p.air : (p.plen==='D'?22:6);
        var cx = clampX(los + air), cy = clampY(lane);
        var dist = Math.hypot(cx-qx, cy-by);
        var flight = 0.35 + dist*0.022;
        // receivers run ~9 yd/s: this is where he is when the ball comes out
        var stemX = Math.min(cx, Math.max(los + 1, cx - 9*flight));
        tThrow = Math.max(tThrow, T0 + (stemX - los + 1)/9 + 0.2);
        var tCatch = tThrow + flight;
      }

      if (S && !(p.ty==='pass' && p.pl)) {
        simInfo = simKeep();
      } else if (p.ty==='sack') {
        var sx = clampX(los + gain), tSack = tThrow + 0.3;
        go(qb, tSack, sx, by+0.8);
        ball.push([tSack, sx, by+0.8]);
        rushers.forEach(function(a,ix){ go(a, tSack, sx+0.6+ix*0.4, by+((ix%3)-1)*1.2); });
        routes(recs, los, tSack, by);
        cover(defense.filter(function(a){return rushers.indexOf(a)<0;}), recs, tSack);
        end = tSack + 0.5;
        tag(qb, p.qi);
        var skN = [];
        (p.sk || []).filter(known).slice(0, 2).forEach(function(id, ix){
          var a = nearestTo(rushers.length ? rushers : defense, sx, by, tSack);
          if (a){ tag(a, id); put(a, tSack, sx + 0.8, by + 0.8 + (ix ? 1.3 : -0.4)); skN.push(wname(id)); }
        });
        events.push({t:tSack, text:'SACK '+gain, x:sx, y:by, kind:'bad', sub: skN.length ? 'SACK · ' + skN.join(', ') : ''});
        if (p.fl) fumbleTail(tSack, sx, by);
      } else if (p.ty==='scramble') {
        var side2 = p.rl==='L' ? -1 : p.rl==='R' ? 1 : (by>W/2?-1:1);
        var tBreak = tThrow + 0.2;
        var sx2 = clampX(los + gain), sy2 = clampY(by + side2*9);
        var tEnd2 = tBreak + Math.max(0.7, Math.hypot(((p.td&&!p.dtd)?Math.max(sx2,110.8):sx2) - (qx+0.5), sy2 - (by + side2*3))/8.5 + 0.3);
        tag(qb, p.ui || p.qi);
        go(qb, tBreak, qx+0.5, by + side2*3);
        go(qb, tEnd2, (p.td&&!p.dtd)?Math.max(sx2,110.8):sx2, sy2);
        ball.push([tBreak, qx+0.8, by+side2*3],[tEnd2, (p.td&&!p.dtd)?Math.max(sx2,110.8):sx2, sy2]);
        rushers.forEach(function(a){ go(a, tBreak, qx+2, by+side2*1.5); });
        routes(recs, los, tEnd2, by);
        pursue(defense.filter(function(a){return rushers.indexOf(a)<0;}), qb, tEnd2, sx2, sy2, 1.0);
        rushers.forEach(function(a){ go(a, tEnd2, sx2-2, sy2-side2*1.5); });
        end = tEnd2 + 0.4;
        events.push({t:tEnd2, text: p.td&&!p.dtd?'TOUCHDOWN':(p.fl?'FUMBLE':((gain>0?'+':'')+gain)), x:sx2, y:sy2, kind:p.td&&!p.dtd?'good':p.fl?'bad':'neutral', sub: stopSub(tEnd2, sx2, sy2)});
        if (p.fl) fumbleTail(tEnd2, sx2, sy2);
      } else {
        if (!S) rushers.forEach(function(a,ix){ go(a, tThrow+0.15, qx+1.4+ix*0.3, by+((ix%4)-1.5)*1.4); });
        if (!p.pl) {
          // no target charted (throwaway / batted / spike-like)
          var tx = los + 6, ty = by > W/2 ? W+2 : -2;
          routes(recs, los, tThrow+0.9, by);
          ball.push([tThrow, qx+0.4, by],[tThrow+0.9, tx, ty]);
          cover(defense.filter(function(a){return rushers.indexOf(a)<0;}), recs, tThrow+0.9);
          end = tThrow + 1.3;
          events.push({t:tThrow+0.9, text:'THROWN AWAY', x:tx, y:clampY(ty), kind:'neutral'});
        } else {
          // target = receiver lined up closest to the lane
          var target = recs.slice().sort(function(a,b){ return Math.abs(a.kf[0][2]-cy)-Math.abs(b.kf[0][2]-cy); })[0] || backs[0];
          var others = recs.filter(function(r){ return r!==target; });
          if (target) {
            tag(target, p.ri); target.anchor = true;
            go(target, tThrow, stemX, (target.kf[0][2]*0.4 + cy*0.6));
            go(target, tCatch, cx, cy);
          }
          tag(qb, p.qi);
          routes(others, los, tCatch, by);
          if (S) { simInfo = simPass(); } else {
          ball.push([tThrow, qx+0.4, by],[tCatch, cx, cy]);
          var coverers = defense.filter(function(a){return rushers.indexOf(a)<0;});
          // the defender aligned closest to the catch point plays the ball; the rest cover
          var nearest = coverers.slice().sort(function(a,b){
            var A=a.kf[0], B=b.kf[0]; return Math.hypot(A[1]-cx,A[2]-cy)-Math.hypot(B[1]-cx,B[2]-cy); })[0];
          cover(coverers.filter(function(a){ return a!==nearest; }), others, tCatch);
          if (p.int) {
            // The pick, then the whole return: who has it, how far, who finally stops him (or whether he scores).
            var pickX = cx + 0.4, pickY = cy + 0.3;
            var ry = p.ry || 0, tb = /touchback/i.test(p.desc || ''), oob = /\b(?:ob|out of bounds)\b/i.test(p.desc || '');
            tag(nearest, p.ii);
            var exI = p.dtd ? 8.8 : tb ? pickX : clampX(pickX - ry);
            var eyI = p.dtd ? clampY(pickY + (W/2 - pickY)*0.6)
                    : tb ? pickY
                    : oob ? (pickY < W/2 ? 1.3 : W - 1.3)
                    : clampY(pickY + (W/2 - pickY)*Math.min(0.5, Math.abs(ry)/60));
            var tRet = tCatch + 0.4 + Math.max(ry || p.dtd ? 0.6 : 0.25, Math.hypot(pickX - exI, pickY - eyI)/8.5);
            // Who stops him comes first: the data says he got there, so the return lasts long enough
            // for him to run there at a real player's speed (never a teleport).
            var chasers = ol.concat(qb, backs, recs), tackled = [], namesI = [];
            var side = eyI < W/2 ? 1 : -1;
            var tkIds = p.dtd ? [] : (p.tk || []).filter(known).slice(0, 2);
            tkIds.forEach(function(id, ix){
              var a = chasers.filter(function(q){ return q.pid === id; })[0] || nearestTo(chasers, exI, eyI, tCatch);
              if (!a) return;
              tag(a, id); a.anchor = true;
              var A = at(a, tCatch), spot = [exI + 1.9, eyI + side*(ix ? 3.2 : 1.4)];
              tRet = Math.max(tRet, tCatch + 0.3 + Math.hypot(spot[0]-A[0], spot[1]-A[1])/8.5);
              tackled.push({a:a, spot:spot}); namesI.push(wname(id));
            });
            var midX = (pickX + exI)/2, midY = (pickY + eyI)/2 + (pickY < W/2 ? -1 : 1);
            if (nearest){ nearest.anchor = true; go(nearest, tCatch, pickX, pickY); go(nearest, tCatch + 0.4, pickX - 0.7, pickY); go(nearest, tRet - (tRet-tCatch-0.4)/2, midX, midY); go(nearest, tRet, exI, eyI); }
            ball.push([tCatch + 0.4, pickX - 0.7, pickY],[tRet - (tRet-tCatch-0.4)/2, midX, midY],[tRet, exI, eyI]);
            tackled.forEach(function(k){ put(k.a, tRet, k.spot[0], k.spot[1], tCatch + 0.3); });
            // everyone else reacts to the pick and runs toward the ball; the speed governor at the end
            // keeps them to real running speed, so on a quick play most of them barely get going
            var done = tackled.map(function(k){ return k.a; });
            chasers.forEach(function(a){
              if (done.indexOf(a) >= 0) return;
              runToward(a, tCatch + 0.3, tRet, exI + (p.dtd ? 3 : 1.5), eyI + side*1.5);
            });
            // his teammates turn and head the same way to block for him
            defense.forEach(function(d){
              if (d === nearest) return;
              var D = at(d, tCatch);
              runToward(d, tCatch + 0.2, tRet, D[0] + (exI - D[0])*0.6, D[1] + (eyI - D[1])*0.45);
            });
            end = tRet + 0.7;
            events.push({t:tCatch, text:'INTERCEPTED', x:cx, y:cy, kind:'bad', turn:true,
                         sub: known(p.ii) ? wname(p.ii) + (who[p.ii][2] ? ' · ' + who[p.ii][2] : '') : ''});
            if (p.dtd) events.push({t:tRet, text:'PICK-SIX', x:exI, y:eyI, kind:'bad', sub: known(p.ii) ? 'TD · ' + wname(p.ii) : 'TOUCHDOWN'});
            else if (tb) events.push({t:tRet, text:'TOUCHBACK', x:exI, y:eyI, kind:'neutral'});
            else if (p.ry != null) events.push({t:tRet, text: ry ? 'RETURN +' + ry : 'NO RETURN', x:exI, y:eyI, kind:'neutral',
                              sub: (oob ? 'PUSHED OB' : namesI.length ? 'TACKLE' : '') + (namesI.length ? (oob ? ' · ' : ' · ') + namesI.join(', ') : '')});
          } else if (!p.c) {
            if (nearest) go(nearest, tCatch, cx+0.9, cy+0.6);
            var pdId = (p.pd || []).filter(known)[0];
            if (pdId) wants.push({id:pdId, t:tCatch, x:cx+0.9, y:cy+0.6, pool:defense});
            ball.push([tCatch+0.25, cx+1.2, cy+0.4]);
            end = tCatch + 0.8;
            events.push({t:tCatch, text:'INCOMPLETE', x:cx, y:cy, kind:'neutral', sub: pdId ? 'DEFENDED · ' + wname(pdId) : ''});
          } else {
            var ex2 = clampX(los + gain + (p.td&&!p.dtd?1:0)); if (p.td&&!p.dtd) ex2 = Math.max(ex2, 110.8);
            var ey2 = clampY(cy + (cy<W/2?-2:2));
            var tEnd3 = tCatch + Math.max(0.35, Math.abs(ex2-cx)*0.1);
            if (target) go(target, tEnd3, ex2, ey2);
            ball.push([tEnd3, ex2, ey2]);
            if (nearest){ go(nearest, tCatch+0.2, cx+1.5, cy+0.8); go(nearest, tEnd3, ex2+0.7, ey2+0.5); }
            pursue(coverers.filter(function(a){return a!==nearest;}), target, tEnd3, ex2, ey2, 0.6);
            end = tEnd3 + 0.4;
            events.push({t:tEnd3, text: p.td&&!p.dtd?'TOUCHDOWN':('+'+gain), x:ex2, y:ey2, kind:p.td&&!p.dtd?'good':'neutral', sub: stopSub(tEnd3, ex2, ey2)});
            if (p.fl) { events.push({t:tEnd3+0.2, text:'FUMBLE', x:ex2, y:ey2-3, kind:'bad'}); fumbleTail(tEnd3, ex2, ey2); }
          }
          } // end as-played outcome
        }
      }
    }
    actors.forEach(function(a){ var k=a.kf[a.kf.length-1]; if (k[0]<end) a.kf.push([end,k[1],k[2]]); a.kf.sort(function(x,y){return x[0]-y[0];}); });
    // SPEED GOVERNOR (as played only). Placeholder circles can't outrun a real player: a move that
    // would need more than ~8 yd/s (average over the move) only gets as far as he could run and he
    // keeps going from there. Named players and whoever has the ball are exempt: the data puts them
    // where they are. The simulation keeps its own timing because its verdict is measured from it.
    if (!S) actors.forEach(function(a){
      if (a.anchor || a.pid) return;
      var px = a.kf[0][1], py = a.kf[0][2];
      for (var i = 1; i < a.kf.length; i++){
        var k = a.kf[i], dt = Math.max(0, k[0] - a.kf[i-1][0]), dx = k[1]-px, dy = k[2]-py, d = Math.hypot(dx, dy), cap = 8*dt;
        if (d > cap){ var f = d > 0 ? cap/d : 0; k[1] = px + dx*f; k[2] = py + dy*f; }
        px = k[1]; py = k[2];
      }
    });
    wants.forEach(function(w){
      // start his pursuit as late as possible but early enough that he can get there at ~8.5 yd/s
      var t0, best = null, bv;
      for (var lead = (w.lead || 1.6); ; lead += 0.2){
        t0 = Math.max(T0, w.t - lead); best = null; bv = 1e9;
        w.pool.forEach(function(a){ if (a.pid || a.claimed) return; var Q = at(a, t0), v = Math.hypot(Q[0]-w.x, Q[1]-w.y); if (v < bv){ bv = v; best = a; } });
        if (!best || bv/(w.t - t0) <= 8.5 || t0 <= T0) break;
      }
      if (!best) return;
      var Q = at(best, t0);
      best.claimed = true;
      if (w.id) tag(best, w.id);
      best.kf = best.kf.filter(function(k){ return k[0] < t0 - 1e-6; });
      best.kf.push([t0, Q[0], Q[1]], [w.t, clampX(w.x), clampY(w.y)]);
      (w.then || []).forEach(function(k){ best.kf.push([k[0], clampX(k[1]), clampY(k[2])]); });
      var last = best.kf[best.kf.length-1];
      if (end > last[0] + 1e-6) best.kf.push([end, last[1], last[2]]);
    });
    ball.sort(function(x,y){return x[0]-y[0];});
    var fdx = p.tg ? Math.min(110, los + p.tg) : null;
    var zones = roles.filter(function(r){ return r.kind==='zone'; }).map(function(r){ return {x:r.lm[0], y:r.lm[1], r:r.label==='deep'?7:4.5}; });
    var cast = [], seen = {};
    actors.forEach(function(a){ if (a.pid && !seen[a.pid]){ seen[a.pid] = 1; cast.push({id:a.pid, side:a.side}); } });
    return { p:p, los:los, fd:fdx, actors:actors, ball:ball, events:events, dur:end, off:p.off, def:p.def, who:who, cast:cast,
             sim: S ? simInfo : null, simKey: S ? simKey : '', zones: zones,
             diagram: boardDiagram() };

    // Pre-snap alignment + the ball's path (plus the target's route), in the draw board's
    // 0..1 coordinates: offense faces up, LOS at 0.5, left sideline = offense's left.
    // Depth eases off downfield so deep plays still fit.
    function boardDiagram(){
      function bx(y){ return Math.max(0.03, Math.min(0.97, y / W)); }
      function by(x){                       // behind the LOS 1:1-ish; downfield eases off so a 46-yd bomb still fits
        var d = x - los;
        var f = d < 0 ? d * 0.025 : 0.46 * (1 - Math.exp(-d / 18));
        return Math.max(0.04, Math.min(0.96, 0.5 - f));
      }
      var arrows = [], pts = [], last = null;
      ball.forEach(function(b){
        if (b[0] < T0 + 0.35) return;
        if (last && Math.hypot(b[1]-last[0], b[2]-last[1]) < 1.5) return;
        pts.push([b[1], b[2]]); last = [b[1], b[2]];
      });
      for (var k = 1; k < pts.length; k++) arrows.push([bx(pts[k-1][1]), by(pts[k-1][0]), bx(pts[k][1]), by(pts[k][0])]);
      if (p.ty==='pass' && p.pl && typeof target !== 'undefined' && target && typeof cx !== 'undefined')
        arrows.push([bx(target.kf[0][2]), by(target.kf[0][1]), bx(cy), by(cx)]);
      return {
        players: actors.map(function(a){ return { side: a.side==='off' ? 'offense' : 'defense', x: bx(a.kf[0][2]), y: by(a.kf[0][1]) }; }),
        arrows: arrows,
        zones: zones.map(function(z){ return { x: bx(z.y), y: by(z.x), r: z.r / W }; })
      };
    }

    // ---- SIMULATION helpers (only used when a preset is chosen) ----
    function alignSim(S){
      var out = [], k, deep = S.deep(los, by);
      // near the goal line the landmarks would sit past the back of the end zone
      if (p.ty!=='run' && !p.pl) deep = deep.map(function(lm){ return [Math.min(lm[0], 118), lm[1]]; });
      if (p.ty==='run'){
        for (k=0;k<4;k++) out.push({a:actor('def', los+1.1, by+dlY[k]), kind:'box'});
        var nLBr = S.box-4;
        for (k=0;k<nLBr;k++) out.push({a:actor('def', los+4.5, by+((k-(nLBr-1)/2)*3.2)), kind:'box'});
        var rest = 11 - S.box, dps = deep.slice(0, rest);
        dps.forEach(function(lm){ out.push({a:actor('def', lm[0]-2, lm[1]), kind:'deep'}); });
        for (k=0;k<rest-dps.length;k++){
          var r = recs[k], ry = r ? r.kf[0][2] : by+(k%2?6:-6);
          out.push({a:actor('def', r ? los+(S.man?1.4:6) : los+8, clampY(r ? ry+(ry<by?0.8:-0.8) : ry)), kind:'cb'});
        }
        return out;
      }
      var nCov = 11 - S.rush, nMan = 0, extra = 0, unders = [];
      if (S.man){ nMan = Math.min(recs.length, nCov - deep.length); extra = nCov - deep.length - nMan; }
      else unders = S.under(los, by);
      var nRushAll = S.rush + (S.extraRush ? extra : 0);
      if (S.extraRush) extra = 0;
      for (k=0;k<4;k++) out.push({a:actor('def', los+1.1, by+dlY[k]), kind:'rush'});
      for (k=4;k<nRushAll;k++){
        var j = k-4, bl = actor('def', los+3.8, clampY(by + (j%2?1:-1)*(2.2 + (j>>1)*2.6)));
        bl.ring = true; out.push({a:bl, kind:'rush', blitz:true});
      }
      for (k=0;k<nMan;k++){
        var rr = recs[k], y0 = rr.kf[0][2];
        out.push({a:actor('def', los+S.press, clampY(y0+(y0<by?0.7:-0.7))), kind:'man', rec:rr});
      }
      var robbers = [[los+7,by],[los+7,by-6],[los+7,by+6]];
      for (k=0;k<extra;k++) out.push({a:actor('def', los+5, robbers[k%3][1]), kind:'zone', lm:robbers[k%3], label:'robber'});
      deep.forEach(function(lm){ out.push({a:actor('def', lm[0]-3, lm[1]), kind:'zone', lm:lm, label:'deep'}); });
      unders.forEach(function(lm){ out.push({a:actor('def', los+4.5, lm[1]), kind:'zone', lm:lm, label:'under'}); });
      return out;
    }

    // The blocking scheme was built for the box the offense actually saw. Extra defenders
    // the preset adds beyond that are the ones nobody is assigned to.
    function runMath(gapOff){
      var real = p.box || 7, charted = !!p.box;
      var boxRoles = roles.filter(function(r){ return r.kind==='box'; });
      var extra = boxRoles.length - real;
      var unb = (extra > 0 && gain > 1) ? extra : 0;   // already stuffed? nothing to take away
      var holeY = by + gapOff;
      var free = boxRoles.slice(4)
        .sort(function(a,b){ return Math.abs(a.a.kf[0][2]-holeY) - Math.abs(b.a.kf[0][2]-holeY); })
        .slice(0, Math.min(unb, 2)).map(function(r){ return r.a; });
      return { box: boxRoles.length, real: real, charted: charted, extra: extra, unblocked: unb, free: free };
    }
    function runVerdict(rm){
      var lines = ['As played: <b>'+rm.real+'</b> in the box'+(rm.charted?'':' (estimated)')+', gain of <b>'+gain+'</b>.',
                   S.name+' puts <b>'+rm.box+'</b> in the box.'];
      var v, kind;
      if (rm.unblocked > 0){ v = 'STOPPED'; kind = 'bad';
        lines.push(rm.extra+' more defender'+(rm.extra>1?'s':'')+' than the blocking was built for, so '+(rm.extra>1?'they come':'he comes')+' free and fill'+(rm.extra>1?'':'s')+' the hole.'); }
      else if (rm.extra > 0){ v = 'STILL STUFFED'; kind = 'bad'; lines.push('The real run already went nowhere; a heavier box only makes it worse.'); }
      else if (rm.extra === 0){ v = 'SAME BOX'; kind = 'neutral'; lines.push('Same numbers the real run faced, so the real gain is shown.'); }
      else { v = 'LIGHTER BOX'; kind = 'good'; lines.push((-rm.extra)+' fewer in the box than the real run faced. The real gain is shown; it would have had more room.'); }
      lines.push('Assumes the offense keeps the same blocking scheme.');
      return { name: S.name, verdict: v, kind: kind, lines: lines };
    }

    function simPass(){
      var blockers = 5 + backs.length;              // backs stay in to protect in this model
      var rushRoles = roles.filter(function(r){ return r.kind==='rush'; });
      var unb = Math.max(0, rushRoles.length - blockers);
      var free = rushRoles.slice().reverse().slice(0, unb).map(function(r){ return r.a; }); // blitzers come free
      var tPress = Infinity;
      free.forEach(function(a){ var s0 = a.kf[0]; tPress = Math.min(tPress, T0 + 0.25 + Math.hypot(s0[1]-qx, s0[2]-by)/7.5); });
      var pressured = tPress < tThrow - 0.05;
      var tRush = pressured ? tPress : tThrow + 0.15;
      rushRoles.forEach(function(r, ix){
        if (free.indexOf(r.a) >= 0) go(r.a, tRush, qx+0.7, by+(ix%2?0.6:-0.6));
        else go(r.a, tRush, qx+2.2+(ix%2)*0.3, by+((ix%5)-2)*1.3);
      });
      roles.forEach(function(r){
        if (r.kind==='man'){
          for (var t=T0+0.1; t<=tCatch+1e-6; t+=0.1){
            var R = at(r.rec, Math.max(T0, t - S.lag));
            go(r.a, t, R[0], R[1]+(R[1]<by?0.5:-0.5));
          }
        } else if (r.kind==='zone'){
          // deep defenders read the QB and break sooner and faster than underneath defenders
          var isDeep = r.label==='deep', speed = isDeep ? 8.5 : 7.5;
          var tDrop = T0 + 1.2, tReact = Math.max(tDrop, tThrow + (isDeep ? 0.2 : 0.3));
          var half = r.label==='deep' ? S.deepHalf : 7;     // zone half-width in yards
          var pos = [r.lm[0], r.lm[1]];
          go(r.a, tDrop, pos[0], pos[1]);
          // between the drop and the break: match whoever threatens the zone
          for (var tz = tDrop + 0.1; tz <= tReact + 1e-6; tz += 0.1){
            var want = [r.lm[0], r.lm[1]];
            var eligible = recs.concat(backs);
            for (var e = 0; e < eligible.length; e++){
              var Q = at(eligible[e], tz);
              if (Math.abs(Q[1] - r.lm[1]) > half) continue;
              if (r.label==='deep'){ if (Q[0] > r.lm[0] - 7 && Q[0] + 2 > want[0]) want = [Q[0] + 2, r.lm[1] + (Q[1]-r.lm[1])*0.6]; }
              else if (Q[0] > los && Q[0] < r.lm[0] + 4){ want = [r.lm[0], r.lm[1] + (Q[1]-r.lm[1])*0.5]; break; }
            }
            var mx = want[0]-pos[0], my = want[1]-pos[1], md = Math.hypot(mx, my), cap = 0.7; // 7 yd/s
            if (md > cap){ mx *= cap/md; my *= cap/md; }
            pos = [pos[0]+mx, pos[1]+my];
            go(r.a, tz, pos[0], pos[1]);
          }
          var dx = cx - pos[0], dy = cy - pos[1], dd = Math.hypot(dx, dy);
          var f = dd > 0 ? Math.min(1, Math.max(0, tCatch - tReact)*speed/dd) : 1;
          go(r.a, tCatch, pos[0]+dx*f, pos[1]+dy*f);
        }
      });
      var best = null;
      roles.forEach(function(r){
        if (r.kind==='rush') return;
        var P = at(r.a, tCatch), d = Math.hypot(P[0]-cx, P[1]-cy);
        if (!best || d < best.d) best = { r:r, d:d };
      });
      var sep = best ? best.d : 99;
      // thresholds follow NFL Next Gen Stats: 1 yard or less is a "tight window"
      var verdict = pressured ? 'PRESSURE' : sep >= 3 ? 'OPEN' : sep > 1 ? 'CONTESTED' : 'COVERED';
      var roleName = !best ? '' : best.r.kind==='man' ? 'his man' : best.r.label==='deep' ? 'a deep-zone defender' : best.r.label==='robber' ? 'the robber' : 'an underneath-zone defender';

      if (pressured){
        ball.push([tPress, qx+0.4, by]);
        end = tPress + 0.9;
        events.push({t:tPress, text:'PRESSURE', x:qx, y:by, kind:'bad'});
      } else {
        ball.push([tThrow, qx+0.4, by],[tCatch, cx, cy]);
        var B = best && best.r.a;
        if (verdict==='OPEN'){
          if (p.c){
            var ex2 = clampX(los + gain + (p.td?1:0)); if (p.td) ex2 = Math.max(ex2, 110.8);
            var ey2 = clampY(cy + (cy<W/2?-2:2)), tEnd3 = tCatch + Math.max(0.35, Math.abs(ex2-cx)*0.1);
            if (target) go(target, tEnd3, ex2, ey2);
            ball.push([tEnd3, ex2, ey2]);
            if (B) go(B, tEnd3, ex2+0.9, ey2+0.6);
            end = tEnd3 + 0.5;
          } else { if (B) go(B, tCatch+0.6, cx+1.2, cy+0.8); end = tCatch + 1.0; }
          events.push({t:tCatch, text:'OPEN', x:cx, y:cy, kind:'good'});
        } else if (verdict==='CONTESTED'){
          if (B) go(B, tCatch+0.2, cx+0.6, cy+0.4);
          end = tCatch + 0.9;
          events.push({t:tCatch, text:'CONTESTED', x:cx, y:cy, kind:'neutral'});
        } else {
          if (B) go(B, tCatch+0.1, cx+0.3, cy+0.2);
          ball.push([tCatch+0.3, cx+1.2, cy-1.0]);
          end = tCatch + 0.9;
          events.push({t:tCatch, text:'COVERED', x:cx, y:cy, kind:'bad'});
        }
      }
      var lines = [];
      var rushLine = 'Rush: <b>'+rushRoles.length+'</b> vs <b>'+blockers+'</b> blockers';
      if (!unb) rushLine += ', so the pocket holds.';
      else if (pressured) rushLine += '. '+unb+' come'+(unb>1?'':'s')+' free and reach'+(unb>1?'':'es')+' the QB '+(tThrow-tPress).toFixed(1)+'s before the real throw.';
      else rushLine += '. '+unb+' come'+(unb>1?'':'s')+' free, but the ball is out '+(tPress-tThrow).toFixed(1)+'s before he arrives.';
      lines.push(rushLine);
      lines.push((pressured ? 'Had he thrown it, the target would be <b>' : 'The target is <b>')+sep.toFixed(1)+' yds</b> from '+roleName+' at the catch point.');
      if (verdict==='OPEN' && p.c) lines.push('Yards after the catch are the real ones.');
      return { name:S.name, verdict:verdict, kind: verdict==='OPEN'?'good':verdict==='CONTESTED'?'neutral':'bad', lines:lines, sep:sep, pressured:pressured };
    }

    // The quarterback kept it (sack, scramble) or nobody was targeted. Routes aren't in the data for
    // these plays, so nothing here claims a receiver was open: it only tests the rush and, on a
    // scramble, whether this defense has someone who can get to the real running path sooner.
    function simKeep(){
      var isSack = p.ty==='sack', isScr = p.ty==='scramble', td = p.td && !p.dtd;
      var blockers = 5 + backs.length;
      var rushRoles = roles.filter(function(r){ return r.kind==='rush'; }), nR = rushRoles.length;
      var real = p.rsh || 4, unb = Math.max(0, nR - blockers);
      var free = rushRoles.slice().reverse().slice(0, unb).map(function(r){ return r.a; });
      var tDue = isSack ? tThrow + 0.3 : isScr ? tThrow + 0.2 : tThrow;   // when the real play broke
      var tPress = Infinity;
      free.forEach(function(a){ var s0 = a.kf[0]; tPress = Math.min(tPress, T0 + 0.25 + Math.hypot(s0[1]-qx, s0[2]-by)/7.5); });
      tPress = Math.max(tPress, tSet + 0.05);
      var pressured = free.length > 0 && tPress < tDue - 0.05, tRush = pressured ? tPress : tDue;
      var lines = [], verdict, kind;
      var rushLine = 'Rush: <b>'+nR+'</b> vs <b>'+blockers+'</b> blockers. The real play saw <b>'+real+'</b>'+(p.rsh?'':' (estimated)')+'.';
      if (unb && !pressured) rushLine += ' '+unb+' come'+(unb>1?'':'s')+' free, but '+(isScr?'he takes off':isSack?'no sooner than the real sack':'the ball is out')+(isSack?'.':' first.');
      tag(qb, isScr ? (p.ui || p.qi) : p.qi);

      // the real running path, used for scrambles
      var sd = p.rl==='L' ? -1 : p.rl==='R' ? 1 : (by>W/2?-1:1);
      var X = clampX(los + gain); if (td) X = Math.max(X, 110.8);
      var Y = clampY(by + sd*9), bxq = qx+0.5, byq = by + sd*3;
      var tEndR = tDue + Math.max(0.7, Math.hypot(X-bxq, Y-byq)/8.5 + 0.3);
      function qAt(t){ var f = Math.max(0, Math.min(1, (t-tDue)/(tEndR-tDue))); return [bxq+(X-bxq)*f, byq+(Y-byq)*f]; }

      var tCov = isScr ? tEndR : tDue + 0.6;
      routes(recs, los, tCov, by);
      roles.forEach(function(r){
        if (r.kind==='man'){
          var M = [r.a.kf[0][1], r.a.kf[0][2]];         // trails his man, never faster than 9 yd/s
          for (var t=T0+0.1; t<=tCov+1e-6; t+=0.1){
            var R = at(r.rec, Math.max(T0, t - S.lag));
            var mx = R[0]-M[0], my = R[1]+(R[1]<by?0.5:-0.5)-M[1], md = Math.hypot(mx, my), mf = md > 0.9 ? 0.9/md : 1;
            M = [M[0]+mx*mf, M[1]+my*mf]; go(r.a, t, M[0], M[1]);
          }
        } else if (r.kind==='zone'){
          var Z = r.a.kf[0], dz = Math.hypot(r.lm[0]-Z[1], r.lm[1]-Z[2]);
          go(r.a, T0 + Math.max(0.6, dz/6), r.lm[0], r.lm[1]);
        }
      });
      rushRoles.forEach(function(r, ix){
        if (free.indexOf(r.a) >= 0) go(r.a, tRush, qx+0.7, by+(ix%2?0.6:-0.6));
        else go(r.a, tRush, qx+2.2+(ix%2)*0.3, by+((ix%5)-2)*1.3);
      });

      if (pressured){
        ball.push([tPress, qx+0.4, by]);
        end = tPress + 0.9;
        verdict = isSack ? 'SACKED SOONER' : 'PRESSURE'; kind = 'bad';
        events.push({t:tPress, text:verdict, x:qx, y:by, kind:'bad'});
        lines.push(rushLine);
        lines.push(unb+' come'+(unb>1?'':'s')+' free and reach'+(unb>1?'':'es')+' the QB '+(tDue-tPress).toFixed(1)+'s before '+(isSack?'the real sack':isScr?'he took off':'the real throw')+'.');
      } else if (isSack){
        lines.push(rushLine);
        // More rushers than got home, or the same rush with man coverage taking away the quick throw: sack stands.
        // The same rush in front of a zone leaves someone underneath, so the ball comes out.
        // A 3-man (or 2-man) rush gets home because of the extra men in coverage. Every preset sends at least
        // four and drops fewer, so those sacks follow the same man/zone rule instead of always standing.
        var size = Math.max(real, 4), xr = nR - real, dropped = real < 4;
        if (nR > size || (nR === size && S.man)){
          var sx = clampX(los + gain);
          go(qb, tDue, sx, by+0.8); ball.push([tDue, sx, by+0.8]);
          rushRoles.slice(0, 2).forEach(function(r, ix){ put(r.a, tDue, sx+0.8, by+(ix?2:0.2)); });
          end = tDue + 0.6; verdict = 'STILL SACKED'; kind = 'bad';
          events.push({t:tDue, text:'SACK '+gain, x:sx, y:by, kind:'bad'});
          lines.push(nR > size ? 'The line lost to fewer rushers than this, so the sack stands.' : 'Tight man coverage takes away the quick throw, so '+(dropped ? 'the bigger rush gets home.' : 'the same rush still gets home.'));
        } else if (nR === size){
          // checkdown to the back, or the nearest receiver if nobody is in the backfield
          var out = backs[0] || recs.slice().sort(function(a, b){ return Math.abs(a.kf[0][2]-by) - Math.abs(b.kf[0][2]-by); })[0];
          var tOut = tDue - 0.15, tGet = tOut + 0.45, O = at(out, tGet);
          ball.push([tOut, qx+0.3, by],[tGet, O[0], O[1]]);
          end = tGet + 0.7; verdict = 'BALL IS OUT'; kind = 'good';
          events.push({t:tGet, text:'BALL IS OUT', x:O[0], y:O[1], kind:'good'});
          lines.push(dropped ? 'The real defense rushed only '+real+' and dropped '+(11-real)+' into coverage. This one drops '+xr+' fewer, so he has somewhere to dump it off.' : 'Same size rush, but this zone leaves room underneath, so he can dump it off before the sack.');
          lines.push('QBs have been sacked on about <b>'+(SACKRATE[nR]||6)+'%</b> of dropbacks against '+nR+' rushers this season.');
          lines.push('Who he throws to is illustrative.');
        } else {
          ball.push([tDue + 0.6, qx+0.3, by]);
          end = tDue + 1.0; verdict = 'TIME TO THROW'; kind = 'good';
          events.push({t:tDue, text:'TIME TO THROW', x:qx, y:by, kind:'good'});
          lines.push((real-nR)+' fewer rusher'+(real-nR>1?'s':'')+' than the one that got home, so the pocket holds past the real sack.');
        }
        lines.push('The data has no routes on a sack, so nobody knows who was really open.');
      } else if (isScr){
        // man defenders are chasing receivers with their backs turned; zone defenders see him go
        var hit = null;
        roles.forEach(function(r){
          if (r.kind==='rush') return;
          r.tr = tDue + (r.kind==='man' ? MANREACT : ZONEREACT);
          var P = at(r.a, r.tr);
          for (var t = r.tr; t <= tEndR + 1e-6; t += 0.05){
            var Q = qAt(t);
            if (Math.hypot(P[0]-Q[0], P[1]-Q[1]) - 1 <= CHASE*(t - r.tr)){ if (!hit || t < hit.t) hit = {t:t, r:r, x:Q[0], y:Q[1]}; break; }
          }
        });
        var sim = hit ? Math.round(hit.x - los) : gain;
        var short = !!hit && hit.t < tEndR - 0.02 && sim < gain;
        var tE = short ? hit.t : tEndR, ex = short ? hit.x : X, ey = short ? hit.y : Y;
        go(qb, tDue, bxq, byq); go(qb, tE, ex, ey);
        ball.push([tDue, bxq+0.3, byq],[tE, ex, ey]);
        roles.forEach(function(r){
          if (r.kind==='rush'){ runToward(r.a, tDue, tE, ex-1.5, ey-sd*1.5, 6.5); return; }
          var P = at(r.a, Math.min(r.tr, tE));
          r.a.kf = r.a.kf.filter(function(k){ return k[0] < Math.min(r.tr, tE) - 1e-6; });
          go(r.a, Math.min(r.tr, tE), P[0], P[1]);
          if (r.tr < tE - 1e-6){
            if (short && r === hit.r){ var d = Math.hypot(ex-P[0], ey-P[1]), f = d > 0 ? Math.max(0, d-0.9)/d : 0; go(r.a, tE, P[0]+(ex-P[0])*f, P[1]+(ey-P[1])*f); }
            else runToward(r.a, r.tr, tE, ex+1.6, ey+(P[1]<ey?-1.6:1.6), 7);
          }
        });
        end = tE + 0.6;
        var g = function(n){ return (n>0?'+':'')+n; };
        if (short){
          var nm = hit.r.kind==='man' ? 'A man defender comes off his receiver' : hit.r.label==='deep' ? 'A deep defender drives downhill' : hit.r.label==='robber' ? 'The robber is watching the QB' : 'An underneath defender has his eyes on the QB';
          verdict = 'STOPPED AT '+g(sim); kind = 'bad';
          events.push({t:tE, text:verdict, x:ex, y:ey, kind:'bad'});
          lines.push('As played: '+(td?'a <b>touchdown</b> run of <b>':'a gain of <b>')+gain+'</b>.');
          lines.push(nm+' and cuts him off '+(gain-sim)+' yd'+(gain-sim>1?'s':'')+' sooner.');
        } else {
          verdict = td ? 'STILL SCORES' : 'SAME RESULT'; kind = td || gain > 0 ? 'good' : 'neutral';
          events.push({t:tE, text: td ? 'TOUCHDOWN' : g(gain), x:ex, y:ey, kind:kind});
          lines.push('As played: '+(td?'a <b>touchdown</b> run of <b>':'a gain of <b>')+gain+'</b>.');
          lines.push('Nobody in this coverage gets to him any sooner, so the real result is shown.');
        }
        lines.push(rushLine);
        lines.push('Assumes he still takes off on the same path.');
      } else {
        ball.push([tThrow, qx+0.4, by]);
        end = tThrow + 0.9; verdict = 'POCKET HOLDS'; kind = 'neutral';
        events.push({t:tThrow, text:verdict, x:qx, y:by, kind:'neutral'});
        lines.push(rushLine);
        lines.push('No intended receiver is in the data, so this only tests the rush.');
      }
      if (p.fl || p.int) lines.push('The real play had a turnover or fumble. The what-if leaves that out.');
      return { name:S.name, verdict:verdict, kind:kind, lines:lines, pressured:pressured };
    }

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

  if (/[?&]pbdebug\b/.test(location.search)) window.__pb = { buildScene: buildScene, presets: PRESET_ORDER, available: simAvailable, hits: function(){ return anim.scene && anim.scene.hits; } };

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
  var view = {x0:0, y0:0, zoom:1, follow:false, yards:120, base:1};
  var MAXZOOM = 6;
  // On-field markup (telestrator). Marks live in field yards, so they hold still through zoom/pan/playback.
  var ink = { on:false, tool:'pen', color:'#facc15', items:[], draft:null, store:{} };
  function inkKey(){ return current ? current.g.id + ':' + current.p.id : ''; }
  function drawInk(){
    var all = ink.draft ? ink.items.concat([ink.draft]) : ink.items;
    all.forEach(function(it){
      var c = ctx, a = it.p[0], b = it.p[1];
      c.save(); c.strokeStyle = it.c; c.fillStyle = it.c; c.lineWidth = 4; c.lineCap = 'round'; c.lineJoin = 'round';
      c.shadowColor = 'rgba(0,0,0,.55)'; c.shadowBlur = 4;
      if (it.k === 'pen'){
        c.beginPath();
        it.p.forEach(function(q, i){ if (i) c.lineTo(X(q[0]), Y(q[1])); else c.moveTo(X(q[0]), Y(q[1])); });
        if (it.p.length === 1) c.lineTo(X(a[0]) + 0.1, Y(a[1]));
        c.stroke();
      } else if (it.k === 'arrow' && b){
        var x1 = X(a[0]), y1 = Y(a[1]), x2 = X(b[0]), y2 = Y(b[1]), ang = Math.atan2(y2-y1, x2-x1), hl = 15;
        c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
        c.beginPath(); c.moveTo(x2, y2);
        c.lineTo(x2 - hl*Math.cos(ang - Math.PI/6), y2 - hl*Math.sin(ang - Math.PI/6));
        c.lineTo(x2 - hl*Math.cos(ang + Math.PI/6), y2 - hl*Math.sin(ang + Math.PI/6));
        c.closePath(); c.fill();
      } else if (it.k === 'ring' && b){
        c.beginPath(); c.arc(X(a[0]), Y(a[1]), Math.hypot(b[0]-a[0], b[1]-a[1]) * view.px, 0, Math.PI*2); c.stroke();
      }
      c.restore();
    });
  }
  function sizeCanvas(){
    var w = cv.parentNode.clientWidth || 800, dpr = window.devicePixelRatio || 1;
    view.yards = w < 700 ? 60 : 120;
    var h = Math.round(w * W / view.yards);
    cv.width = Math.round(w*dpr); cv.height = Math.round(h*dpr);
    cv.style.height = h+'px';
    ctx.setTransform(dpr,0,0,dpr,0,0);
    view.base = w / view.yards; view.px = view.base * view.zoom; view.w = w; view.h = h;
    clampView();
  }
  function clampView(){
    var vw = view.yards/view.zoom, vh = W/view.zoom;
    view.x0 = Math.max(0, Math.min(120 - vw, view.x0));
    view.y0 = Math.max(0, Math.min(W - vh, view.y0));
  }
  function refreshZoomUI(){
    var z = $('zlvl'); if (z) z.textContent = view.zoom.toFixed(1).replace('.0','') + '×';
    var f = $('zfollow'); if (f) f.setAttribute('aria-pressed', view.follow ? 'true':'false');
    var zo = $('zout'), zi = $('zin'); if (zo) zo.disabled = view.zoom <= 1.001; if (zi) zi.disabled = view.zoom >= MAXZOOM - 0.001;
    // one finger may scroll the page until the field is zoomed; then it pans the field
    cv.style.touchAction = (ink.on || view.zoom > 1.001) ? 'none' : 'pan-y';
    cv.style.cursor = ink.on ? 'crosshair' : (view.zoom > 1.001 ? 'grab' : '');
    root.classList.toggle('pb-inking', !!ink.on);
    var ib = $('inkbtn'); if (ib) ib.setAttribute('aria-pressed', ink.on ? 'true' : 'false');
    var it = $('inktools'); if (it) it.hidden = !ink.on;
    var ub = $('inkundo'); if (ub) ub.disabled = !ink.items.length;
    var cb = $('inkclear'); if (cb) cb.disabled = !ink.items.length;
  }
  function redraw(){ refreshZoomUI(); anim.draw(); }
  function setZoom(z, ax, ay){
    z = Math.max(1, Math.min(MAXZOOM, z));
    if (ax == null){ ax = view.w/2; ay = view.h/2; }
    var wx = ax/view.px + view.x0, wy = ay/view.px + view.y0;
    view.zoom = z; view.px = view.base * z;
    view.x0 = wx - ax/view.px; view.y0 = wy - ay/view.px;
    if (z <= 1.001) { view.zoom = 1; view.px = view.base; view.follow = false; if (view.yards >= 120) view.x0 = 0; view.y0 = 0; }
    clampView(); redraw();
  }
  function fitView(scene){
    view.zoom = 1; view.px = view.base; view.y0 = 0; view.follow = false;
    if (view.yards >= 120 || !scene){ view.x0 = 0; }
    else {
      var xs = [scene.los-14]; scene.ball.forEach(function(b){ xs.push(b[1]); });
      var lo = Math.min.apply(null, xs), hi = Math.max.apply(null, xs) + 6;
      view.x0 = Math.max(0, Math.min(120 - view.yards, (lo+hi)/2 - view.yards/2));
    }
    refreshZoomUI();
  }
  // Zoom to where the action happens: line of scrimmage, the ball's whole path, the first-down line.
  function frameView(scene, force){
    if (!scene) return fitView(null);
    var xs = [scene.los - 7], ys = [], i;
    scene.ball.forEach(function(b){ xs.push(b[1]); ys.push(b[2]); });
    var x0 = Math.min.apply(null, xs) - 4, x1 = Math.max.apply(null, xs) + 6;
    var y0 = Math.min.apply(null, ys) - 9, y1 = Math.max.apply(null, ys) + 9;
    var z = Math.min(view.yards/(x1-x0), W/(y1-y0), MAXZOOM);
    if (z < 1.35){                                      // long play: auto-framing shows the whole field,
      if (!force) return fitView(scene);               // but an explicit Frame press must always zoom in
      z = 1.6;
    }
    view.zoom = z; view.px = view.base * z; view.follow = false;
    view.x0 = (x0+x1)/2 - view.yards/z/2; view.y0 = (y0+y1)/2 - W/z/2;
    clampView(); refreshZoomUI();
  }
  function camera(scene){
    if (!scene){ view.x0 = 0; view.y0 = 0; return; }
    if (view.zoom > 1.001) frameView(scene); else fitView(scene);
  }
  function X(x){ return (x - view.x0) * view.px; }
  function Y(y){ return (y - view.y0) * view.px; }

  function drawField(scene){
    var c = ctx, px = view.px;
    c.fillStyle = '#1f6f3a'; c.fillRect(0,0,view.w,view.h);
    for (var yd=10; yd<110; yd+=5){ if ((yd/5)%2===0){ c.fillStyle='#22783f'; c.fillRect(X(yd),0,5*px,view.h); } }
    // end zones
    c.fillStyle = scene ? shade(teamColor(scene.off), -0.35) : '#164e2b'; c.fillRect(X(0),0,10*px,view.h);
    c.fillStyle = scene ? shade(teamColor(scene.def), -0.35) : '#164e2b'; c.fillRect(X(110),0,10*px,view.h);
    if (scene){
      c.save(); c.fillStyle='rgba(255,255,255,.55)'; c.font = '700 '+Math.min(46,Math.max(12,px*3.2))+'px Anton, Impact, sans-serif'; c.textAlign='center'; c.textBaseline='middle';
      [[5,scene.off],[115,scene.def]].forEach(function(z){ c.save(); c.translate(X(z[0]), view.h/2); c.rotate(z[0]<60?-Math.PI/2:Math.PI/2); c.fillText(z[1],0,0); c.restore(); });
      c.restore();
    }
    c.strokeStyle='rgba(255,255,255,.55)'; c.lineWidth=1;
    for (yd=10; yd<=110; yd+=5){ c.beginPath(); c.moveTo(X(yd)+.5,0); c.lineTo(X(yd)+.5,view.h); c.stroke(); }
    c.strokeStyle='rgba(255,255,255,.4)';
    for (yd=11; yd<110; yd++){ if (yd%5===0) continue; [1, HASH.L, HASH.R, W-1].forEach(function(hy){
      c.beginPath(); c.moveTo(X(yd)+.5, Y(hy)-px*0.35); c.lineTo(X(yd)+.5, Y(hy)+px*0.35); c.stroke(); }); }
    c.fillStyle='rgba(255,255,255,.6)'; c.font='700 '+Math.min(34,Math.max(10,px*1.9))+'px "Roboto Mono", monospace'; c.textAlign='center'; c.textBaseline='middle';
    for (yd=20; yd<=100; yd+=10){ var n = yd<=60 ? yd-10 : 110-yd; c.fillText(String(n), X(yd), Y(8)); c.fillText(String(n), X(yd), Y(W-8)); }
    if (!scene) return;
    c.lineWidth = 3;
    c.strokeStyle = '#3b82f6'; c.beginPath(); c.moveTo(X(scene.los),0); c.lineTo(X(scene.los),view.h); c.stroke();
    if (scene.fd && scene.fd < 110){ c.strokeStyle = '#facc15'; c.beginPath(); c.moveTo(X(scene.fd),0); c.lineTo(X(scene.fd),view.h); c.stroke(); }
  }

  function drawScene(scene, t){
    if (scene && view.follow && view.zoom > 1.001){
      var fb = sample(scene.ball, t);
      view.x0 = fb[0] - view.yards/view.zoom/2; view.y0 = fb[1] - W/view.zoom/2; clampView();
    }
    drawField(scene);
    if (!scene) return;
    var c = ctx, r = Math.max(3.5, view.px*0.85);
    var offC = teamColor(scene.off), defC = teamColor(scene.def);
    // ball trail
    var tr = []; for (var s=0; s<=t; s+=0.05) tr.push(sample(scene.ball, s));
    c.strokeStyle='rgba(255,255,255,.5)'; c.setLineDash([4,4]); c.lineWidth=1.5; c.beginPath();
    tr.forEach(function(q,i){ if(i) c.lineTo(X(q[0]),Y(q[1])); else c.moveTo(X(q[0]),Y(q[1])); }); c.stroke(); c.setLineDash([]);
    // SIMULATION: shade each zone defender's landmark so viewers can read the coverage
    (scene.zones||[]).forEach(function(z){
      c.beginPath(); c.ellipse(X(z.x), Y(z.y), z.r*view.px, z.r*view.px*0.75, 0, 0, Math.PI*2);
      c.fillStyle = rgba(defC, 0.13); c.fill();
      c.setLineDash([5,4]); c.lineWidth = 1.2; c.strokeStyle = rgba(defC, 0.55); c.stroke(); c.setLineDash([]);
    });
    var turnedAt = Infinity;
    scene.events.forEach(function(e){ if (e.turn && e.t < turnedAt) turnedAt = e.t; });
    var drawn = [];
    scene.actors.forEach(function(a){
      var q = sample(a.kf, t), P = a.pid && scene.who && scene.who[a.pid], rr = P ? r*1.45 : r;
      // a player who has the ball after a turnover wears the other team's colors
      var side = a.side;
      c.beginPath(); c.arc(X(q[0]), Y(q[1]), rr, 0, Math.PI*2);
      if (side==='off'){ c.fillStyle=offC; c.fill(); c.lineWidth=1.5; c.strokeStyle='#fff'; c.stroke(); }
      else { c.fillStyle= P ? rgba(defC, 0.9) : 'rgba(11,11,13,.55)'; c.fill(); c.lineWidth=2.5; c.strokeStyle= P ? '#fff' : defC; c.stroke();
        if (a.ring){ c.beginPath(); c.arc(X(q[0]),Y(q[1]), rr+3.5, 0, Math.PI*2); c.lineWidth=1.5; c.strokeStyle='#fff'; c.stroke(); } }
      if (P){
        drawn.push({id:a.pid, x:X(q[0]), y:Y(q[1]), r:rr});
        if (P[1] != null && rr >= 6){
          var fs = Math.max(8, rr*1.05);
          c.font = '700 '+fs+'px "Roboto Mono", monospace'; c.textAlign='center'; c.textBaseline='middle';
          c.lineWidth = 2.5; c.strokeStyle = 'rgba(0,0,0,.65)'; c.strokeText(String(P[1]), X(q[0]), Y(q[1])+0.5);
          c.fillStyle = '#fff'; c.fillText(String(P[1]), X(q[0]), Y(q[1])+0.5);
        }
      }
    });
    scene.hits = drawn;
    var b = sample(scene.ball, t);
    var turned = scene.events.some(function(e){ return e.turn && t>=e.t; });
    // the ball rides just off a numbered carrier's shoulder so his number stays readable
    var bx = X(b[0]), by_ = Y(b[1]);
    drawn.forEach(function(h){ if (Math.hypot(bx-h.x, by_-h.y) < h.r*1.1){ bx = h.x + h.r*0.85; by_ = h.y - h.r*0.85; } });
    c.save(); c.translate(bx, by_); c.rotate(-0.35);
    c.beginPath(); c.ellipse(0,0, r*0.95, r*0.6, 0, 0, Math.PI*2);
    c.fillStyle = turned ? defC : '#8b4513'; c.fill(); c.lineWidth=1.5; c.strokeStyle='#fff'; c.stroke(); c.restore();
    var pills = [];
    scene.events.forEach(function(e){
      if (t < e.t) return;
      var label = e.text, fs = Math.min(30, Math.max(12, view.px*2.1)), sfs = Math.max(10, fs*0.52), sub = e.sub || '';
      c.font = '400 '+fs+'px Anton, Impact, sans-serif'; c.textAlign='center'; c.textBaseline='bottom';
      var w = c.measureText(label).width + 14, subH = sub ? sfs + 5 : 0;
      if (sub){ c.font = '700 '+sfs+'px "Roboto Mono", monospace'; w = Math.max(w, c.measureText(sub).width + 14); }
      var lx = Math.max(w/2+4, Math.min(view.w-w/2-4, X(e.x))), ly = Y(e.y)-r-6;
      // near the top edge the label would cover the players it describes, so it slides to the side of them
      if (ly - fs - 6 - subH < 4){
        var H = fs + 8 + subH, b0 = sample(scene.ball, Math.max(0, e.t - 0.5)), b1 = sample(scene.ball, e.t);
        var left = Math.abs(b1[0]-b0[0]) > 0.3 ? b1[0] < b0[0] : X(e.x) > view.w/2;   // the side the ball is heading: open field
        lx = Math.max(w/2+4, Math.min(view.w-w/2-4, X(e.x) + (left ? -1 : 1)*(w/2 + r*3.6)));
        ly = Math.max(view.w < 560 ? 84 : 44, Y(e.y) - H/2) + fs + 6 + subH;   // 44px keeps clear of the badge and zoom buttons
      }
      c.fillStyle = e.kind==='good' ? 'rgba(22,101,52,.95)' : e.kind==='bad' ? 'rgba(153,27,27,.95)' : 'rgba(11,11,13,.85)';
      // labels never stack on top of each other: a later one slides down past the earlier one
      var ph = fs + 8 + subH;
      for (var pass_ = 0; pass_ < 4; pass_++){
        var hit_ = pills.filter(function(q){ return lx-w/2 < q.x+q.w && lx+w/2 > q.x && ly-fs-6-subH < q.y+q.h && ly-fs-6-subH+ph > q.y; })[0];
        if (!hit_) break;
        ly = hit_.y + hit_.h + 4 + fs + 6 + subH;
      }
      pills.push({x:lx-w/2, y:ly-fs-6-subH, w:w, h:ph});
      roundRect(c, lx-w/2, ly-fs-6-subH, w, fs+8+subH, 5); c.fill();
      c.font = '400 '+fs+'px Anton, Impact, sans-serif'; c.fillStyle='#fff'; c.fillText(label, lx, ly-subH);
      if (sub){ c.font = '700 '+sfs+'px "Roboto Mono", monospace'; c.fillStyle='rgba(255,255,255,.92)'; c.fillText(sub, lx, ly-1); }
    });
    drawInk();
  }
  function roundRect(c,x,y,w,h,r){ c.beginPath(); c.moveTo(x+r,y); c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r); c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r); c.closePath(); }
  function rgba(hex, a){
    var n = parseInt(hex.slice(1),16); return 'rgba('+(n>>16)+','+((n>>8)&255)+','+(n&255)+','+a+')';
  }
  function shade(hex, f){
    var n = parseInt(hex.slice(1),16), r=n>>16, g=(n>>8)&255, b=n&255;
    function m(v){ return Math.round(f<0 ? v*(1+f) : v+(255-v)*f); }
    return 'rgb('+m(r)+','+m(g)+','+m(b)+')';
  }

  // ---------- playback ----------
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // CSS can't stop SVG animations: park the tour badge's little route drawing on its last frame instead
  if (reduceMotion) Array.prototype.forEach.call(document.querySelectorAll('.pb-guide-route'), function(v){ if (v.pauseAnimations){ v.setCurrentTime(2.5); v.pauseAnimations(); } });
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

  // ---------- zoom controls ----------
  function zoomBy(f){ setZoom(view.zoom * f); }
  $('zin').onclick = function(){ zoomBy(1.6); };
  $('zout').onclick = function(){ zoomBy(1/1.6); };
  $('zfit').onclick = function(){ fitView(anim.scene); redraw(); };
  $('zframe').onclick = function(){ frameView(anim.scene, true); redraw(); };
  $('zfollow').onclick = function(){
    view.follow = !view.follow;
    if (view.follow && view.zoom < 2) setZoom(2.6); else redraw();
  };
  function setTool(t){ ink.tool = t; Array.prototype.forEach.call(root.querySelectorAll('.pb-tool'), function(b){ b.setAttribute('aria-pressed', b.dataset.tool === t ? 'true':'false'); }); }
  function setColor(c){ ink.color = c; Array.prototype.forEach.call(root.querySelectorAll('.pb-swatch'), function(b){ b.setAttribute('aria-pressed', b.dataset.c === c ? 'true':'false'); }); }
  $('inkbtn').onclick = function(){ ink.on = !ink.on; ink.draft = null; redraw(); };
  Array.prototype.forEach.call(root.querySelectorAll('.pb-tool'), function(b){ b.onclick = function(){ setTool(b.dataset.tool); }; });
  Array.prototype.forEach.call(root.querySelectorAll('.pb-swatch'), function(b){ b.onclick = function(){ setColor(b.dataset.c); }; });
  function inkUndo(){ if (ink.items.length){ ink.items.pop(); redraw(); } }
  $('inkundo').onclick = inkUndo;
  $('inkclear').onclick = function(){ ink.items.length = 0; redraw(); };
  $('inksave').onclick = function(){
    if (!anim.scene) return;
    try {
      var a = document.createElement('a');
      a.download = (boardLabel().replace(/[^a-z0-9\-_ ]/gi,'').trim() || 'afc-north-play') + '.png';
      a.href = cv.toDataURL('image/png'); a.click();
    } catch (x) {}
  };
  var ptrs = {}, pinch = 0;
  function local(e){ var r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function world(e){ var q = local(e); return [q[0]/view.px + view.x0, q[1]/view.px + view.y0]; }
  cv.addEventListener('pointerdown', function(e){
    if (!ink.on && view.zoom <= 1.001 && e.pointerType === 'touch') return;
    ptrs[e.pointerId] = local(e); try { cv.setPointerCapture(e.pointerId); } catch (x) {}
    pinch = 0;
    if (ink.on && Object.keys(ptrs).length === 1 && anim.scene){
      var w0 = world(e);
      ink.draft = { k: ink.tool, c: ink.color, p: ink.tool === 'pen' ? [w0] : [w0, w0] };
      redraw();
    } else if (view.zoom > 1.001) cv.style.cursor = 'grabbing';
  });
  cv.addEventListener('pointermove', function(e){
    if (!ptrs[e.pointerId]) return;
    var now = local(e), prev = ptrs[e.pointerId], ids = Object.keys(ptrs);
    if (ids.length >= 2){
      ptrs[e.pointerId] = now;
      ink.draft = null;                          // a second finger means pinch, not draw
      var a = ptrs[ids[0]], b = ptrs[ids[1]], d = Math.hypot(a[0]-b[0], a[1]-b[1]);
      if (pinch) setZoom(view.zoom * d / pinch, (a[0]+b[0])/2, (a[1]+b[1])/2);
      pinch = d; return;
    }
    ptrs[e.pointerId] = now;
    if (ink.on){
      if (!ink.draft) return;
      var w1 = world(e);
      if (ink.draft.k === 'pen'){
        var lp = ink.draft.p[ink.draft.p.length-1];
        if (Math.hypot((w1[0]-lp[0])*view.px, (w1[1]-lp[1])*view.px) < 3) return;
        ink.draft.p.push(w1);
      } else ink.draft.p[1] = w1;
      redraw(); return;
    }
    if (view.zoom <= 1.001) return;
    view.follow = false;
    view.x0 -= (now[0]-prev[0]) / view.px; view.y0 -= (now[1]-prev[1]) / view.px;
    clampView(); redraw();
  });
  function endPtr(e){
    delete ptrs[e.pointerId]; pinch = 0;
    if (ink.draft){
      var d = ink.draft; ink.draft = null;
      var keep = d.k === 'pen' ? d.p.length >= 1 : Math.hypot(d.p[1][0]-d.p[0][0], d.p[1][1]-d.p[0][1]) > 0.3;
      if (keep && e.type === 'pointerup') ink.items.push(d);
      redraw();
    }
    refreshZoomUI();
  }
  cv.addEventListener('pointerup', endPtr); cv.addEventListener('pointercancel', endPtr);
  // Ctrl/⌘ + scroll (and trackpad pinch) zooms; plain scroll still scrolls the page.
  cv.addEventListener('wheel', function(e){
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    var p = local(e); setZoom(view.zoom * Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.006), p[0], p[1]);
  }, { passive:false });
  cv.addEventListener('dblclick', function(){ if (ink.on) return; if (view.zoom > 1.001){ fitView(anim.scene); redraw(); } else { frameView(anim.scene, true); redraw(); } });

  // click a numbered circle on the field
  var downAt = null;
  cv.addEventListener('pointerdown', function(e){ downAt = local(e); });
  cv.addEventListener('click', function(e){
    if (OVERLAY || ink.on || !anim.scene || !anim.scene.hits) return;
    var q = local(e); if (downAt && Math.hypot(q[0]-downAt[0], q[1]-downAt[1]) > 6) return;
    var best = null, bd = 1e9;
    anim.scene.hits.forEach(function(h){ var d = Math.hypot(q[0]-h.x, q[1]-h.y); if (d <= Math.max(h.r*1.5, 16) && d < bd){ bd = d; best = h; } });
    if (best) openProfile(best.id, null);
  });
  cv.addEventListener('pointermove', function(e){
    if (OVERLAY || ink.on || e.buttons || !anim.scene || !anim.scene.hits) return;
    var q = local(e), on = anim.scene.hits.some(function(h){ return Math.hypot(q[0]-h.x, q[1]-h.y) <= Math.max(h.r*1.5, 16); });
    cv.style.cursor = on ? 'pointer' : (view.zoom > 1.001 ? 'grab' : '');
  });


  // ---------- keyboard ----------
  // Only while focus is inside the play browser, so the homepage scrolls normally.
  document.addEventListener('keydown', function(e){
    if (!OVERLAY && !root.contains(document.activeElement)) return;
    var tag = (e.target.tagName||'').toLowerCase();
    if (tag==='input' || tag==='select' || tag==='textarea') return;
    if (e.key===' ' ){ e.preventDefault(); if (current) (anim.playing ? anim.stop() : anim.play()); }
    if ((e.ctrlKey || e.metaKey) && (e.key==='z' || e.key==='Z') && ink.items.length){ e.preventDefault(); inkUndo(); return; }
    if (e.key==='Escape' && ink.on){ ink.on = false; ink.draft = null; redraw(); return; }
    if (e.key==='+' || e.key==='='){ e.preventDefault(); zoomBy(1.6); }
    if (e.key==='-' || e.key==='_'){ e.preventDefault(); zoomBy(1/1.6); }
    if (e.key==='0'){ e.preventDefault(); fitView(anim.scene); redraw(); }
    if ((e.key==='d' || e.key==='D') && current && simAvailable(current.p)){
      var opts = [''].concat(PRESET_ORDER);
      setDefense(opts[(opts.indexOf(simKey)+1) % opts.length]);
    }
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
    var m = /^#play=([A-Za-z0-9_]+)\.(\d+)\.([A-Z]{2,3})\.(off|def|all)(?:\.(c0|c1|m2|c2|c3|c4))?$/.exec(location.hash);
    return m ? { g:m[1], p:+m[2], t:m[3], s:m[4], d:m[5]||'' } : null;
  }
  function readHash(){
    var h = hashPlay(); if (!h) return;
    if (TEAM[h.t]) state.team = h.t;
    state.side = h.s; state.game = h.g;
    simKey = h.d;
    pendingPlay = { g:h.g, p:h.p, auto: OVERLAY && PARAMS.get('autoplay') !== '0' };
  }
  // A new #play=... link typed or clicked while the page is open switches plays right away
  // (before, only a full page load picked it up).
  function applyHash(){
    var h = hashPlay(); if (!h) return;
    if (TEAM[h.t]) state.team = h.t;
    state.side = h.s; state.game = h.g; simKey = h.d;
    pendingPlay = { g:h.g, p:h.p, auto:true };
    if (!started){ start(); }
    else if (index){
      buildTeamSelect(); buildGameSelect(); syncSeg(); $('def').value = simKey;
      current = null;                       // force the list to re-resolve the play
      refresh();
    }
    if (!OVERLAY && !root.hidden){ var st = root.querySelector('.pb-stage'); if (st) st.scrollIntoView({block:'start', behavior:'auto'}); }
  }
  window.addEventListener('hashchange', applyHash);
  function playHash(){ return '#play=' + current.g.id + '.' + current.p.id + '.' + state.team + '.' + state.side + (simKey ? '.'+simKey : ''); }
  function writeHash(){
    if (!current) return;
    try {   // some embedded/sandboxed frames refuse history changes; sharing is a nicety, never fatal
      history.replaceState(null, '', location.pathname + location.search + playHash());
    } catch (e) {}
  }
  // Phones open their own share sheet; everywhere else the link is copied.
  var shareTimer = null;
  function shareSay(msg){
    var b = $('share'); b.textContent = msg; clearTimeout(shareTimer);
    shareTimer = setTimeout(function(){ b.textContent = '🔗 Share this play'; }, 2500);
  }
  $('share').onclick = function(){
    if (!current) return;
    var url = 'https://afcnortherners.com/' + playHash(), text = boardLabel();
    track('playbook_share', { defense: simKey || 'as_played' });
    if (navigator.share && window.matchMedia && matchMedia('(pointer: coarse)').matches){
      navigator.share({ title: 'AFC Northerners Playbook', text: text, url: url }).catch(function(){});
      return;
    }
    function manual(){ window.prompt('Copy this link:', url); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function(){ shareSay('✓ Link copied'); }, manual);
    else manual();
  };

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
    window.addEventListener('resize', function(){
      if (root.hidden) return;
      var w0 = view.w, y0 = view.yards;
      sizeCanvas();
      if (view.w === w0){ redraw(); return; }    // height-only resize (phone address bar): same zoom and pan, but sizing the canvas wiped it
      if (view.yards !== y0) camera(anim.scene); // phone <-> desktop layout switch: reframe
      redraw();
    });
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
  if (OVERLAY){ var em = $('empty'); if (em) em.textContent = 'Waiting for a play link (…#play=game.play.TEAM.off)'; }
  if (narrow.matches) $('filtersBox').removeAttribute('open');
  sizeCanvas(); drawScene(null, 0); refreshZoomUI();
  if (pendingPlay || OVERLAY){
    // shared play link (or broadcast mode): load straight away
    start();
    if (!OVERLAY){ var sec = document.getElementById('playbook'); if (sec) sec.scrollIntoView(); }
  } else if ('IntersectionObserver' in window){
    var io = new IntersectionObserver(function(es){
      if (es.some(function(e){ return e.isIntersecting; })){ io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(root);
  } else { start(); }
})();


/* ---------- how-to guide: "try one" buttons set up a real search ---------- */
(function(){
  var TRIES = {
    'cin-deep':  { team:'CIN', side:'off', tags:['Deep shot'] },
    'cle-2min':  { team:'CLE', side:'off', clock:'2min' },
    'pit-sack':  { team:'PIT', side:'all', types:['Sack'] },
    'bal-blitz': { team:'BAL', side:'off', tags:['Blitzed'] }
  };
  function el(id){ return document.getElementById(id); }
  function fire(node, type){ node.dispatchEvent(new Event(type, { bubbles:true })); }
  function clickChip(boxId, label, wantOn){
    var box = el(boxId); if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll('button'), function(b){
      var on = b.getAttribute('aria-pressed') === 'true';
      if (b.textContent.trim() === label ? !on : (wantOn === 'only' && on)) b.click();
    });
  }
  function apply(c){
    var team = el('pb-team'); if (!team || !team.options.length) return false;
    // start from a clean slate, then set the lane
    var reset = el('pb-reset'); if (reset) reset.click();
    team.value = c.team; fire(team, 'change');
    Array.prototype.forEach.call(el('pb-side').children, function(b){ if (b.dataset.v === c.side) b.click(); });
    if (c.clock){ el('pb-clock').value = c.clock; fire(el('pb-clock'), 'change'); }
    (c.types || []).forEach(function(l){ clickChip('pb-fty', l); });
    (c.tags || []).forEach(function(l){ clickChip('pb-ftag', l); });
    var box = el('pb-filtersBox'); if (box) box.open = true;
    setTimeout(function(){
      var list = el('pb-rows'); if (!list) return;
      var first = list.querySelector('.pb-row');
      list.scrollIntoView({ behavior:'smooth', block:'start' });
      if (first) first.click();
    }, 350);
    return true;
  }
  document.addEventListener('click', function(e){
    var b = e.target.closest ? e.target.closest('.pb-try') : null; if (!b) return;
    var c = TRIES[b.dataset.try]; if (!c) return;
    var real = el('pb-tab-real'); if (real && real.getAttribute('aria-selected') !== 'true') real.click();
    var tries = 0;
    (function go(){ if (apply(c) || ++tries > 25) return; setTimeout(go, 250); })();   // data loads lazily, so wait for it
  });
})();


/* guide: one-time "pop" the first time it scrolls into view, so people notice it */
(function(){
  var g = document.getElementById('pb-guide'); if (!g || !('IntersectionObserver' in window)) return;
  var io = new IntersectionObserver(function(es){
    es.forEach(function(e){ if (e.isIntersecting){ g.classList.add('pb-pop'); io.disconnect(); } });
  }, { threshold:0.6 });
  io.observe(g);
})();

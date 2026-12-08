/* js/ui.js — 화면 전환, 연출, 진행 */
(function () {
  'use strict';

  var G = window.GameEngine;
  var AI = window.AIEngine;
  var Net = window.Net;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var sleep = function (ms) { return new Promise(function (res) { setTimeout(res, ms); }); };
  var wait = function (ms) { return sleep(ms / S.speed); };
  var esc = function (s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  };
  var fmt = function (tpl, vars) {
    return tpl.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] == null ? m : vars[k]; });
  };

  var S = {
    speed: 1,
    chars: null,
    phrases: null,
    difficulty: 'normal',
    match: null,
    agents: {},
    rand: Math.random,
    mySeat: 1,
    animals: {},
    lobbyAnimals: {},
    lobbyHumanSeat: 1,
    chosenAnimal: null,
    myCard: null,
    seen: null,
    round: 1,
    boardRound: 1,
    tags: {},
    othersTags: {},
    accuseCount: {},
    votes: {},
    myAccusations: 0,
    accusedThisRound: false,
    lastChatAt: 0,
    chatTimer: null,
    metrics: { responseTimes: [], messages: 0, lastPromptAt: 0 },
    pending: null,
    result: null,
    total: { games: 0, score: 0 }
  };

  // ---------------------------------------------------------------- timer
  var Timer = {
    total: 0, left: 0, running: false, iv: null,
    start: function (ms) {
      this.stop();
      this.total = ms; this.left = ms; this.running = true;
      var bar = $('#timer');
      bar.classList.remove('is-done', 'is-mine');
      this.paint();
      var self = this;
      this.iv = setInterval(function () { self.tick(); }, 100);
    },
    tick: function () {
      if (!this.running) { return; }
      this.left -= 100;
      if (this.left <= 0) {
        this.left = 0; this.paint(); this.stop();
        $('#timer').classList.add('is-done');
        return;
      }
      this.paint();
    },
    paint: function () {
      $('#timer-fill').style.width = Math.max(0, (this.left / this.total) * 100) + '%';
    },
    pause: function () { this.running = false; },
    resume: function () { if (!this.running && this.left > 0) { this.running = true; } },
    stop: function () { clearInterval(this.iv); this.iv = null; this.running = false; },
    mine: function (ms) { this.start(ms); $('#timer').classList.add('is-mine'); }
  };

  // ---------------------------------------------------------------- helpers
  function animalById(id) {
    return S.chars.animals.filter(function (a) { return a.id === id; })[0] || S.chars.animals[0];
  }
  function animalName(id) { return animalById(id).name; }

  function avatarSVG(animalId, colorHex, propId) {
    return '<svg viewBox="0 0 100 100" style="color:' + colorHex + '" aria-hidden="true">' +
      '<use href="#a-' + animalId + '"></use>' +
      '<use href="#cloak"></use>' +
      (propId ? '<use href="#prop-' + propId + '"></use>' : '') +
      '</svg>';
  }

  function seatOrder() {
    var out = [];
    for (var i = 0; i < 8; i++) { out.push(((S.mySeat - 1 + i) % 8) + 1); }
    return out;
  }
  function seatPos(i) {
    var a = (180 + i * 45) * Math.PI / 180;
    return { x: 50 + 41 * Math.sin(a), y: 47 - 39 * Math.cos(a) };
  }

  function showScreen(name) {
    $$('.screen').forEach(function (s) { s.classList.remove('is-active'); });
    $('#screen-' + name).classList.add('is-active');
  }

  var toastTimer = null;
  function showToast(text, ms) {
    var t = $('#toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 1900);
  }

  function haptic(ms) { if (navigator.vibrate) { try { navigator.vibrate(ms || 12); } catch (e) {} } }

  // ---------------------------------------------------------------- 로딩
  async function boot() {
    var q = urlParams();
    if (q) {
      if (q.get('seed') != null && q.get('seed') !== '') { S.seedParam = Number(q.get('seed')) >>> 0; }
      if (q.get('fast')) { S.speed = 2.5; }
    }
    try {
      var res = await Promise.all([
        fetch('data/characters.json').then(function (r) { return r.json(); }),
        fetch('data/phrases.json').then(function (r) { return r.json(); }),
        fetch('assets/characters.svg').then(function (r) { return r.text(); })
      ]);
      S.chars = res[0];
      S.phrases = res[1];
      var holder = document.createElement('div');
      holder.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      holder.setAttribute('aria-hidden', 'true');
      holder.innerHTML = res[2];
      document.body.insertBefore(holder, document.body.firstChild);
    } catch (e) {
      document.body.insertAdjacentHTML('beforeend',
        '<div style="position:fixed;inset:0;display:grid;place-items:center;padding:30px;text-align:center;font-size:14px;color:#f6f1e6;background:#14121c">' +
        '게임 파일을 불러오지 못했어요.<br>인터넷 연결을 확인하고 새로고침해 주세요.</div>');
      return;
    }
    buildTitle();
    buildLobby();
    wireGlobal();
    loadTotal();
  }

  function loadTotal() {
    try {
      var raw = localStorage.getItem('wic.total');
      if (raw) { S.total = JSON.parse(raw); }
    } catch (e) {}
  }
  function saveTotal() {
    try { localStorage.setItem('wic.total', JSON.stringify(S.total)); } catch (e) {}
  }

  // ---------------------------------------------------------------- 타이틀
  var DIFF_DESC = {
    easy: 'AI들이 잘 속고, 가끔 엉뚱한 사람을 의심합니다.',
    normal: 'AI들이 증언을 꼼꼼히 따지고, 희생양도 만듭니다.',
    sharp: 'AI들이 말투와 반응 속도까지 의심합니다.'
  };

  function buildTitle() {
    var picks = ['fox', 'owl', 'cat'];
    $('#logo-masks').innerHTML = picks.map(function (id, i) {
      return avatarSVG(id, ['#E0453F', '#2F6FE0', '#2FA35A'][i], ['hat', 'ribbon', 'glasses'][i]);
    }).join('');

    $$('.diff').forEach(function (b) {
      b.addEventListener('click', function () {
        S.difficulty = b.dataset.diff;
        $$('.diff').forEach(function (x) {
          x.classList.toggle('is-on', x === b);
          x.setAttribute('aria-checked', x === b ? 'true' : 'false');
        });
        $('#diff-desc').textContent = DIFF_DESC[S.difficulty];
      });
    });
    $('#diff-desc').textContent = DIFF_DESC.normal;

    $('#btn-solo').addEventListener('click', function () { enterLobby(); });
    $('#btn-room').addEventListener('click', function () {
      showToast('온라인 방은 다음 업데이트에서 열려요');
    });
    $('#btn-rules').addEventListener('click', showRules);
    $('#btn-about').addEventListener('click', showAbout);
  }

  function showRules() {
    openModal(
      '<button class="icon-btn close-x" data-close>✕</button>' +
      '<h2>규칙</h2>' +
      '<p class="lead">가면을 쓴 8명 중 범인 1명을 찾으면 됩니다. 한 판 약 3분.</p>' +
      '<div class="rule-body">' +
      '<h4>역할</h4><ul>' +
      '<li><span class="k">범인 1명</span> — 최종 투표에서 최다 득표를 피하면 승리</li>' +
      '<li><span class="k">공범 1명</span> — 범인을 알지만 티 내지 않고, 범인이 살아남으면 같이 승리</li>' +
      '<li><span class="k">탐정 6명</span> — 증거를 모아 범인을 지목하면 승리</li>' +
      '</ul>' +
      '<h4>가면</h4><ul>' +
      '<li>번호 1~8, 망토 4색(색마다 2명), 소품 4종(모자·리본·안경·지팡이, 각 2명)</li>' +
      '<li>8명의 색+소품 조합은 모두 다릅니다. 단서를 모으면 한 명으로 좁혀집니다.</li>' +
      '</ul>' +
      '<h4>한 라운드</h4><ul>' +
      '<li>증거 카드 1장을 몰래 뽑습니다 (진짜 단서·소문·꽝·돋보기·알리바이)</li>' +
      '<li>번호 순서로 증언합니다 — 그대로 말하기 / 다르게 말하기(거짓) / 말하지 않기</li>' +
      '<li>정해진 문장으로 대화하고, 한 명을 고발할 수 있습니다 (투표 아님)</li>' +
      '</ul>' +
      '<h4>마무리</h4><ul>' +
      '<li>3라운드 뒤 가장 많이 고발된 1명이 최후 변론 → 전원 최종 투표</li>' +
      '<li>동점이면 동점자 사이에서 룰렛이 돌아 1명을 고릅니다</li>' +
      '<li>판결 뒤 모두가 서로를 사람 / AI로 감별합니다 (맞히면 +1, 틀리면 −1)</li>' +
      '</ul>' +
      '<h4>점수</h4><ul>' +
      '<li>탐정 승리: 탐정 전원 +3, 범인에게 투표한 탐정 +1</li>' +
      '<li>범인 승리: 범인 +5, 공범 +3 (한 표도 안 받으면 +2 더)</li>' +
      '<li>사람/AI 감별: 맞힌 태그 +1, 틀린 태그 −1, 모름 0 · 변장 보너스 +1씩</li>' +
      '</ul>' +
      '<p class="muted" style="margin-top:12px">혼자 하기에서는 나 빼고 7명이 모두 AI지만, 게임이 끝날 때까지는 알 수 없습니다.</p>' +
      '</div>' +
      '<button class="btn primary" data-close style="margin-top:14px"><span class="btn-main">알겠어요</span></button>'
    );
  }

  function showAbout() {
    openModal(
      '<button class="icon-btn close-x" data-close>✕</button>' +
      '<h2>만든 사람</h2>' +
      '<p class="lead">기획서 〈범인은 누굴까?〉 1단계(M1~M3) 구현판</p>' +
      '<div class="rule-body" style="margin-top:10px">' +
      '<p>가면을 쓴 사람과 AI가 섞인 8명 중 범인을 찾는 추리 게임입니다. 순수 HTML/CSS/JS로 만들어 서버 없이 브라우저에서 바로 돌아갑니다.</p>' +
      '<p style="margin-top:8px" class="muted">온라인 멀티플레이(M4)는 다음 업데이트에서 Firebase Realtime Database로 붙일 예정입니다.</p>' +
      '</div>'
    );
  }

  // ---------------------------------------------------------------- 대기실
  function buildLobby() {
    $('#lobby-back').addEventListener('click', function () { showScreen('title'); });
    $('#btn-start').addEventListener('click', function () {
      if (!S.chosenAnimal) { return; }
      startGame();
    });
    $('#animal-grid').innerHTML = S.chars.animals.map(function (a) {
      return '<button class="animal" data-animal="' + a.id + '">' +
        avatarSVG(a.id, '#4a435f', null) + '<span>' + a.name + '</span></button>';
    }).join('');
    $$('#animal-grid .animal').forEach(function (b) {
      b.addEventListener('click', function () { pickAnimal(b.dataset.animal); });
    });
  }

  function enterLobby() {
    S.chosenAnimal = null;
    S.lobbyHumanSeat = S.seedParam != null
      ? (Math.abs(S.seedParam) % 8) + 1
      : 1 + Math.floor(Math.random() * 8);
    S.lobbyAnimals = {};
    var pool = G.shuffle(S.chars.animals.map(function (a) { return a.id; }), Math.random);
    var idx = 0;
    for (var s = 1; s <= 8; s++) {
      if (s === S.lobbyHumanSeat) { continue; }
      S.lobbyAnimals[s] = pool[idx++];
    }
    showScreen('lobby');
    var diffName = { easy: '순한', normal: '보통', sharp: '날카로운' }[S.difficulty] || '보통';
    var pill = $('#screen-lobby .pill');
    if (pill) { pill.textContent = '혼자 하기 · ' + diffName; }
    $('#btn-start').disabled = true;
    $('#lobby-status').textContent = '캐릭터를 선택하세요';
    $$('#animal-grid .animal').forEach(function (b) { b.classList.remove('is-on', 'taken'); });
    renderLobbySeats(0);
    // AI가 한 명씩 들어온다
    var aiSeats = [1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== S.lobbyHumanSeat; });
    aiSeats.forEach(function (seat, i) {
      setTimeout(function () {
        if (!$('#screen-lobby').classList.contains('is-active')) { return; }
        renderLobbySeats(i + 1);
        haptic(6);
      }, 420 + i * 330);
    });
  }

  function renderLobbySeats(arrived) {
    var order = [];
    for (var i = 0; i < 8; i++) { order.push(((S.lobbyHumanSeat - 1 + i) % 8) + 1); }
    var aiSeats = [1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== S.lobbyHumanSeat; });
    var filled = {};
    aiSeats.slice(0, arrived).forEach(function (s) { filled[s] = true; });
    if (S.chosenAnimal) { filled[S.lobbyHumanSeat] = true; }

    $('#lobby-seats').innerHTML = order.map(function (seat) {
      var me = seat === S.lobbyHumanSeat;
      var animal = S.lobbyAnimals[seat];
      var on = filled[seat];
      return '<div class="lobby-seat ' + (on ? 'filled ' : '') + (me ? 'me' : '') + '">' +
        '<span class="ls-num">' + seat + '</span>' +
        (on
          ? avatarSVG(animal, me ? '#E8B52A' : '#4a435f', null) + '<span class="ls-name">' + animalName(animal) + '</span>'
          : '<span class="ls-wait" style="font-size:22px">?</span><span class="ls-wait">기다리는 중</span>') +
        (me ? '<span class="ls-wait" style="color:#f5d98a">' + (on ? '나' : '나 · 고르세요') + '</span>' : '') +
        '</div>';
    }).join('');

    if (S.chosenAnimal && arrived >= 7) {
      $('#lobby-status').textContent = '모두 입장했어요. 시작해 볼까요?';
    }
  }

  function pickAnimal(id) {
    if (S.chosenAnimal === id) { S.chosenAnimal = null; }
    else {
      S.chosenAnimal = id;
      // AI가 이미 가져갔으면 그 자리를 다른 동물로 바꿔 준다
      var others = [1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== S.lobbyHumanSeat; });
      others.forEach(function (s) {
        if (S.lobbyAnimals[s] === id) {
          var used = {};
          for (var k in S.lobbyAnimals) { if (S.lobbyAnimals[k]) { used[S.lobbyAnimals[k]] = 1; } }
          var free = S.chars.animals.map(function (a) { return a.id; }).filter(function (a) { return !used[a]; });
          S.lobbyAnimals[s] = free[Math.floor(Math.random() * free.length)];
        }
      });
    }
    S.lobbyAnimals[S.lobbyHumanSeat] = S.chosenAnimal || 'cat';
    if (!S.chosenAnimal) { delete S.lobbyAnimals[S.lobbyHumanSeat]; }
    $$('#animal-grid .animal').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.animal === S.chosenAnimal);
    });
    var taken = {};
    for (var s2 in S.lobbyAnimals) { if (Number(s2) !== S.lobbyHumanSeat) { taken[S.lobbyAnimals[s2]] = 1; } }
    $$('#animal-grid .animal').forEach(function (b) {
      b.classList.toggle('taken', !!taken[b.dataset.animal] && b.dataset.animal !== S.chosenAnimal);
    });
    var n = Object.keys(S.lobbyAnimals).filter(function (k) { return Number(k) !== S.lobbyHumanSeat; }).length;
    renderLobbySeats(Math.min(7, Math.max(0, n)));
    $('#btn-start').disabled = !S.chosenAnimal;
    $('#lobby-status').textContent = S.chosenAnimal
      ? G.roJosa(animalName(S.chosenAnimal)) + ' 입장합니다'
      : '캐릭터를 선택하세요';
    haptic(8);
  }

  // ---------------------------------------------------------------- 게임 시작
  function urlParams() {
    try { return new URLSearchParams(location.search); } catch (e) { return null; }
  }
  function startGame() {
    var seed = S.seedParam != null ? S.seedParam : ((Date.now() ^ 0x5f3759df) >>> 0);
    S.seedParam = null; // 한 판 더는 새 판으로
    var match = G.createMatch({ seed: seed, difficulty: S.difficulty, humanSeat: S.lobbyHumanSeat });
    S.match = match;
    S.mySeat = match.humanSeat;
    S.rand = G.makeRng((seed ^ 0xa5f1c3) >>> 0);
    S.animals = {};
    for (var s = 1; s <= 8; s++) { S.animals[s] = S.lobbyAnimals[s] || 'cat'; }
    S.agents = {};
    var tier = AI.tierFor(S.difficulty);
    for (var i = 1; i <= 8; i++) {
      S.agents[i] = AI.createAgent(match, i, tier, S.rand);
      AI.attachMatch(S.agents[i], match);
    }
    S.round = 1; S.boardRound = 1; S.tags = {}; S.othersTags = {}; S.gameOver = false;
    S.accuseCount = {}; S.votes = {}; S.myAccusations = 0; S.seen = null;
    S.metrics = { responseTimes: [], messages: 0, lastPromptAt: 0 };
    S.result = null;

    showScreen('game');
    $('#case-name').textContent = match.caseItem.name;
    renderSeats();
    renderMyCard(null, false);
    renderBoard();
    updateVoteBadges();
    setPhase('준비', '가면 배정');
    runMatch();
  }

  async function runMatch() {
    await introMasks();
    for (var r = 1; r <= 3; r++) {
      await playRound(r);
    }
    await bestArgumentPhase();
    var verdict = await finalVotePhase();
    await verdictPhase(verdict);
    await detectionPhase();
    await revealPhase(verdict);
    showResult(verdict);
  }

  function introMasks() {
    return new Promise(function (resolve) {
      var match = S.match;
      var mask = G.maskOf(match, S.mySeat);
      var role = match.roles[S.mySeat];
      var roleName = role === 'culprit' ? '범인' : (role === 'accomplice' ? '공범' : '탐정');
      var roleDesc = role === 'culprit'
        ? '탐정들을 따돌리세요. 최종 투표에서 최다 득표를 피하면 이깁니다.'
        : role === 'accomplice'
          ? (match.culpritSeat + '번 ' + G.josa(animalName(S.animals[match.culpritSeat]), '이', '가') + ' 범인입니다. 티 내지 말고 살아남으세요.')
          : '증거를 모아 범인을 지목하세요. 3라운드 뒤 최종 투표가 있습니다.';
      openModal(
        '<div class="center-text">' +
        '<p class="dim small">가면을 쓰고 자리에 앉습니다…</p>' +
        '<div style="margin:10px auto 6px;width:120px;height:120px" class="pop">' +
        avatarSVG(S.animals[S.mySeat], mask.colorHex, mask.prop) + '</div>' +
        '<h2>' + S.mySeat + '번 ' + animalName(S.animals[S.mySeat]) + '</h2>' +
        '<p class="lead">' + mask.colorName + ' 망토 · ' + mask.propName + '</p>' +
        '<div style="margin:12px 0 6px"><span class="title-chip" style="font-size:14px">내 역할 · ' + roleName + '</span></div>' +
        '<p class="small dim" style="margin-top:8px">' + roleDesc + '</p>' +
        '</div>' +
        '<button class="btn primary" id="intro-ok" style="margin-top:14px"><span class="btn-main">시작하기</span></button>',
        { locked: true }
      );
      var done = false;
      var go = function () {
        if (done) { return; }
        done = true;
        closeModal();
        resolve();
      };
      $('#intro-ok').addEventListener('click', go);
      setTimeout(go, 8000);
    });
  }

  // ---------------------------------------------------------------- 렌더
  function renderSeats() {
    var wrap = $('#seats');
    wrap.innerHTML = '';
    var order = seatOrder();
    order.forEach(function (seat, i) {
      var mask = G.maskOf(S.match, seat);
      var pos = seatPos(i);
      var node = document.createElement('div');
      node.className = 'seat' + (seat === S.mySeat ? ' is-me' : '');
      node.dataset.seat = seat;
      node.style.left = pos.x + '%';
      node.style.top = pos.y + '%';
      node.innerHTML =
        '<div class="avatar-wrap">' +
        '<div class="avatar">' + avatarSVG(S.animals[seat], mask.colorHex, mask.prop) + '</div>' +
        '<span class="num">' + seat + '</span>' +
        '<span class="votes">0</span>' +
        '</div>' +
        '<span class="name">' + animalName(S.animals[seat]) + '</span>';
      wrap.appendChild(node);
    });
  }

  function seatNode(seat) { return $('.seat[data-seat="' + seat + '"]'); }

  function updateVoteBadges(counts) {
    var c = counts || S.accuseCount;
    $$('.seat').forEach(function (n) {
      var v = c[n.dataset.seat] || 0;
      n.classList.toggle('has-votes', v > 0);
      n.querySelector('.votes').textContent = v;
    });
  }

  function markSpeaking(seat, ms) {
    var n = seatNode(seat);
    if (!n) { return; }
    n.classList.add('is-speaking');
    setTimeout(function () { n.classList.remove('is-speaking'); }, ms || 2200);
  }

  function bubbleFor(seat, text, cls) {
    if (!text) { return; }
    var idx = seatOrder().indexOf(seat);
    var pos = seatPos(idx);
    var below = pos.y < 44;
    var b = document.createElement('div');
    b.className = 'bubble ' + (cls || '') + (below ? ' below' : '');
    b.style.left = pos.x + '%';
    b.style.top = pos.y + '%';
    b.style.marginTop = below ? '46px' : '-50px';
    b.textContent = text;
    b.style.opacity = '0';
    $('#bubbles').appendChild(b);
    var appRect = $('#app').getBoundingClientRect();
    var box = b.getBoundingClientRect();
    var cx = appRect.left + (pos.x / 100) * appRect.width;
    var half = box.width / 2 + 8;
    var clamped = Math.min(Math.max(cx, appRect.left + half), appRect.right - half);
    b.style.left = (clamped - appRect.left) + 'px';
    b.style.opacity = '';
    requestAnimationFrame(function () { b.classList.add('show'); });
    markSpeaking(seat, 2600 / S.speed);
    setTimeout(function () {
      b.classList.remove('show');
      setTimeout(function () { b.remove(); }, 300);
    }, 3200 / S.speed);
    var all = $$('#bubbles .bubble');
    if (all.length > 3) { all[0].remove(); }
  }

  function setPhase(roundLabel, phaseName) {
    $('#phase-round').textContent = roundLabel;
    $('#phase-name').textContent = phaseName;
  }

  function renderMyCard(card, open) {
    var el = $('#mycard');
    el.classList.toggle('is-open', !!open);
    el.classList.toggle('empty', !card);
    if (card) {
      $('#mycard-front').innerHTML =
        '<span class="card-label">' + esc(card.label) + '</span>' +
        '<span class="card-text">' + esc(card.text) + '</span>';
    }
  }

  function renderActions(list, hint) {
    var box = $('#actions');
    box.innerHTML = '';
    if (hint) {
      var h = document.createElement('div');
      h.className = 'action-hint';
      h.style.width = '100%';
      h.textContent = hint;
      box.appendChild(h);
    }
    (list || []).forEach(function (a) {
      var b = document.createElement('button');
      b.dataset.action = a.id || '';
      b.className = 'btn ' + (a.cls || 'ghost') + ' slim';
      b.innerHTML = '<span class="btn-main" style="font-size:14.5px">' + esc(a.label) + '</span>' +
        (a.sub ? '<span class="btn-sub">' + esc(a.sub) + '</span>' : '');
      b.disabled = !!a.disabled;
      b.addEventListener('click', a.onClick);
      box.appendChild(b);
    });
  }

  function renderBoard() {
    var round = S.match.rounds[S.boardRound - 1];
    var items = round.testimonies.slice(-2);
    var box = $('#board-list');
    if (!items.length) {
      box.innerHTML = '<p class="dim">아직 증언이 없어요</p>';
    } else {
      box.innerHTML = items.map(function (t) {
        var text = testimonyText(t) || '…';
        return '<p><b>' + t.seat + '번</b> ' + esc(text.length > 34 ? text.slice(0, 33) + '…' : text) + '</p>';
      }).join('');
    }
    $$('#board-tabs b').forEach(function (b) {
      b.classList.toggle('on', Number(b.dataset.r) === S.boardRound);
    });
  }

  function testimonyText(t) {
    var P = S.phrases.testimony;
    if (t.mode === 'silent') { return P.silent; }
    switch (t.type) {
      case 'clue': return fmt(P.card, { text: G.predText(t.pred) });
      case 'rumor': return fmt(P.rumor, { text: G.predText(t.pred) });
      case 'dud':
        if (t.mode === 'lie' && t.pred) { return fmt(P.card, { text: G.predText(t.pred) }); }
        return P.dud;
      case 'alibi': return t.alibiSeat ? fmt(P.alibi, { n: t.alibiSeat }) : P.silent;
      case 'magnifier':
        if (!t.target) { return P.dud; }
        if (t.pred && (t.mode === 'lie' || t.seenCard)) { return fmt(P.magnifier, { n: t.target, text: G.predText(t.pred) }); }
        if (t.seenCard && t.seenCard.type === 'rumor') {
          return fmt(P.magnifierRumor, { n: t.target, text: G.predText(t.seenCard.pred) });
        }
        return fmt(P.magnifierDud, { n: t.target });
      default: return null;
    }
  }

  // ---------------------------------------------------------------- 라운드
  async function playRound(r) {
    S.round = r;
    S.boardRound = r;
    S.accusedThisRound = false;
    renderBoard();
    await drawPhase(r);
    await testimonyPhase(r);
    await chatPhase(r);
    for (var s = 1; s <= 8; s++) { AI.soften(S.agents[s]); }
    showToast('라운드 ' + r + ' 종료');
    await wait(500);
  }

  function dealCards(r) {
    // AI들은 조용히 카드를 뽑고, 돋보기면 볼 사람을 고른다
    for (var s = 1; s <= 8; s++) {
      if (s === S.mySeat) { continue; }
      var card = G.cardOf(S.match, r, s);
      if (card.type === 'magnifier') {
        var ranked = AI.rank(S.agents[s]);
        var target = (S.rand() < 0.6 && ranked.length) ? ranked[0].seat : (1 + Math.floor(S.rand() * 8));
        if (target === s) { target = (target % 8) + 1; }
        AI.absorbMagnifier(S.agents[s], S.match, target, G.cardOf(S.match, r, target));
      }
      AI.absorbOwnCard(S.agents[s], S.match, card, r, S.rand);
    }
  }

  async function drawPhase(r) {
    setPhase('라운드 ' + r, '증거 뽑기');
    var card = G.cardOf(S.match, r, S.mySeat);
    S.myCard = card;
    S.seen = null;
    renderMyCard(null, false);
    dealCards(r);
    Timer.start(5000);

    await new Promise(function (resolve) {
      var done = false;
      var finish = function (how) {
        if (done) { return; }
        done = true;
        S.pending = null;
        resolve(how);
      };
      S.pending = finish;
      renderActions([{
        id: 'draw',
        label: '증거 카드 뽑기',
        cls: 'primary',
        sub: '한 장만, 아무도 못 봐요',
        onClick: function () { finish('draw'); }
      }], '카드를 뽑아 내용을 확인하세요');
      S.metrics.lastPromptAt = Date.now();
      setTimeout(function () { finish('auto'); }, 6000);
    });

    S.metrics.responseTimes.push(Date.now() - (S.metrics.lastPromptAt || Date.now()));
    S.pending = null;
    renderMyCard(card, true);
    haptic(20);
    Timer.pause();

    // 알리바이면 대상 확정
    if (card.type === 'alibi') {
      G.resolveAlibi(S.match, r, S.mySeat, S.rand);
    }
    if (card.type === 'magnifier') {
      var target = await pickMagnifierTarget();
      S.seen = { target: target, card: G.cardOf(S.match, r, target) };
      showToast(target + '번 카드: ' + S.seen.card.text, 2600);
    }

    await new Promise(function (resolve) {
      renderActions([{
        id: 'to-testimony',
        label: '증언하러 가기',
        cls: 'primary',
        sub: '번호 순서로 말해요',
        onClick: resolve
      }], card.type === 'alibi'
        ? card.alibiSeat + '번은 범인이 아니라는 알리바이를 확인했어요'
        : card.type === 'magnifier'
          ? '본 내용은 비밀 — 말해도 되고, 숨겨도 됩니다'
          : '');
    });
    Timer.stop();
  }

  function pickMagnifierTarget() {
    return new Promise(function (resolve) {
      var html = '<div class="sheet-handle"></div><h3>돋보기</h3>' +
        '<p class="sub">누구의 카드를 몰래 볼까요?</p><div class="seat-picker">' +
        seatOrder().map(function (s) {
          return '<button class="seat-pick" data-t="' + s + '"' + (s === S.mySeat ? ' disabled' : '') + '>' +
            avatarSVG(S.animals[s], G.maskOf(S.match, s).colorHex, null) +
            '<span>' + s + '번 ' + animalName(S.animals[s]) + '</span></button>';
        }).join('') + '</div>';
      openSheet(html, { locked: true });
      var done = false;
      var finish = function (t) {
        if (done) { return; }
        done = true;
        closeSheet();
        resolve(t);
      };
      $$('#sheet .seat-pick').forEach(function (b) {
        b.addEventListener('click', function () { finish(Number(b.dataset.t)); });
      });
      setTimeout(function () {
        var opts = [1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== S.mySeat; });
        finish(opts[Math.floor(Math.random() * opts.length)]);
      }, 6000);
    });
  }

  async function testimonyPhase(r) {
    setPhase('라운드 ' + r, '증언');
    Timer.start(20000);
    var round = S.match.rounds[r - 1];
    for (var i = 1; i <= 8; i++) {
      var seat = i;
      var stmt;
      if (seat === S.mySeat) {
        Timer.pause();
        stmt = await humanTestimony();
        Timer.resume();
      } else {
        stmt = AI.planTestimony(S.agents[seat], S.match, S.rand);
      }
      stmt.seat = seat;
      stmt.round = r;
      round.testimonies.push(stmt);
      var text = testimonyText(stmt);
      if (text) { bubbleFor(seat, text); }
      for (var t2 = 1; t2 <= 8; t2++) {
        if (t2 !== seat) { AI.observe(S.agents[t2], seat, stmt); }
      }
      renderBoard();
      await wait(seat === S.mySeat ? 1500 : 2350);
    }
    Timer.stop();
  }

  function lieOptions() {
    var mask = G.maskOf(S.match, S.mySeat);
    var out = [];
    var seen = {};
    var add = function (pred) {
      var t = G.predText(pred);
      if (seen[t]) { return; }
      seen[t] = 1;
      out.push({ pred: pred, text: t });
    };
    var others = G.shuffle([1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== S.mySeat; }), S.rand);
    for (var i = 0; i < others.length && out.length < 4; i++) {
      var om = G.maskOf(S.match, others[i]);
      if (om.color !== mask.color) { add({ t: 'isColor', v: om.color }); }
      if (om.prop !== mask.prop) { add({ t: 'isProp', v: om.prop }); }
      if ((om.seat % 2) !== (mask.seat % 2)) { add({ t: 'parity', odd: om.seat % 2 === 1 }); }
    }
    add({ t: 'notColor', v: mask.color });
    add({ t: 'range', lo: mask.seat <= 4 ? 5 : 1, hi: mask.seat <= 4 ? 8 : 4 });
    return out.slice(0, 4);
  }

  function humanTestimony() {
    var card = S.myCard;
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (mode, pred) {
        if (done) { return; }
        done = true;
        closeSheet();
        var stmt = { mode: mode, type: card.type };
        if (mode === 'truth') {
          if (card.type === 'clue' || card.type === 'rumor') { stmt.pred = card.pred; }
          if (card.type === 'alibi') { stmt.alibiSeat = card.alibiSeat; }
          if (card.type === 'magnifier' && S.seen) {
            stmt.target = S.seen.target;
            stmt.seenCard = S.seen.card;
            if (S.seen.card.type === 'clue') { stmt.pred = S.seen.card.pred; }
          }
        }
        if (mode === 'lie') {
          stmt.pred = pred;
          if (card.type === 'magnifier' && S.seen) { stmt.target = S.seen.target; }
        }
        S.metrics.responseTimes.push(Date.now() - (S.metrics.lastPromptAt || Date.now()));
        resolve(stmt);
      };

      var cardLine = '<div class="chip-btn wide tall" style="background:rgba(253,248,238,.96);color:#241f2e">' +
        '<span class="card-label">' + esc(card.label) + '</span><br>' +
        '<b style="font-size:13px">' + esc(card.type === 'alibi' && card.alibiSeat
          ? card.alibiSeat + '번은 범인이 아니다'
          : card.text) + '</b></div>' +
        (card.type === 'magnifier' && S.seen
          ? '<div class="chip-btn wide" style="margin-top:6px;background:rgba(154,124,224,.16);color:#d9ccff">' +
            '몰래 본 ' + S.seen.target + '번 카드 · ' + esc(S.seen.card.text) + '</div>'
          : '');

      var html = '<div class="sheet-handle"></div>' +
        '<h3>내 차례 · ' + S.mySeat + '번 ' + animalName(S.animals[S.mySeat]) + '</h3>' +
        '<p class="sub">어떻게 말할까요? (8초 안에 고르면 돼요)</p>' + cardLine +
        '<div class="row stack" style="margin-top:10px">' +
        '<button class="chip-btn wide tall" data-m="truth">그대로 말하기</button>' +
        '<button class="chip-btn wide tall" data-m="lie">다르게 말하기 <span class="muted">(거짓)</span></button>' +
        '<button class="chip-btn wide tall" data-m="silent">말하지 않기</button>' +
        '</div>';
      openSheet(html, { locked: true });
      S.metrics.lastPromptAt = Date.now();
      $$('#sheet [data-m]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (b.dataset.m !== 'lie') { finish(b.dataset.m); return; }
          // 거짓말 내용 고르기
          var opts = lieOptions();
          openSheet('<div class="sheet-handle"></div><h3>뭐라고 말할까요?</h3>' +
            '<p class="sub">카드에 적힌 것과 다른 내용을 말합니다</p>' +
            '<div class="row stack">' + opts.map(function (o, i) {
              return '<button class="chip-btn wide" data-lie="' + i + '">“' + esc(o.text) + '”</button>';
            }).join('') + '</div>', { locked: true });
          $$('#sheet [data-lie]').forEach(function (bb) {
            bb.addEventListener('click', function () {
              finish('lie', opts[Number(bb.dataset.lie)].pred);
            });
          });
        });
      });
      setTimeout(function () { finish('silent'); }, 8000);
    });
  }

  // ---------------------------------------------------------------- 자유 대화
  async function chatPhase(r) {
    setPhase('라운드 ' + r, '자유 대화');
    Timer.start(20000);
    S.lastChatAt = 0;
    S.phaseKey = 'chat';
    renderChatActions();
    var stopped = false;
    var humanDone = new Promise(function (res) { S.endChat = function () { stopped = true; res(); }; });
    var aiLoop = (async function () {
      var seats = G.shuffle([1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== S.mySeat; }), S.rand);
      for (var i = 0; i < seats.length; i++) {
        if (stopped) { return; }
        var seat = seats[i];
        var plan = AI.planChat(S.agents[seat], S.match, S.rand, S.phrases);
        if (plan.lines.length) { bubbleFor(seat, plan.lines.join(' ')); }
        if (plan.accuse) { addAccusation(r, seat, plan.accuse); }
        await wait(1500 + S.rand() * 1100);
      }
    })();
    var timeout = sleep(20000 / S.speed).then(function () { stopped = true; S.endChat && S.endChat(); });
    await Promise.race([humanDone, aiLoop, timeout]);
    S.phaseKey = null;
    Timer.stop();
  }

  function addAccusation(r, from, target) {
    S.match.accusations.push({ round: r, from: from, target: target });
    S.accuseCount[target] = (S.accuseCount[target] || 0) + 1;
    updateVoteBadges();
    for (var s = 1; s <= 8; s++) {
      if (s !== from) { AI.observeAccusation(S.agents[s], from, target); }
    }
    var n = seatNode(target);
    if (n) { n.classList.add('pop'); setTimeout(function () { n.classList.remove('pop'); }, 320); }
  }

  function renderChatActions() {
    if (S.phaseKey !== 'chat') { return; }
    var canSpeak = Date.now() - S.lastChatAt > 4600;
    renderActions([
      {
        id: 'say',
        label: canSpeak ? '말하기' : '잠시…',
        sub: canSpeak ? '정해진 문장' : Math.ceil((4600 - (Date.now() - S.lastChatAt)) / 1000) + '초',
        disabled: !canSpeak,
        onClick: openChatSheet
      },
      {
        id: 'accuse',
        label: S.accusedThisRound ? '고발 완료' : '고발',
        sub: '라운드에 1명',
        disabled: S.accusedThisRound,
        onClick: openAccuseSheet
      },
      {
        id: 'next',
        label: '다음 단계',
        cls: 'primary',
        sub: '건너뛰기',
        onClick: function () { S.endChat && S.endChat(); }
      }
    ], '문장으로 의심하고, 마음에 걸리는 사람을 고발하세요');
  }

  function openChatSheet() {
    var P = S.phrases.chat;
    var cats = [
      { id: 'suspect', name: '의심' }, { id: 'deny', name: '번호' },
      { id: 'react', name: '반응' }, { id: 'propose', name: '제안' }
    ];
    var html = '<div class="sheet-handle"></div><h3>말하기</h3>' +
      '<p class="sub">N에는 말할 번호를 넣습니다</p>' +
      '<div class="row" style="margin-bottom:8px">' +
      cats.map(function (c, i) {
        return '<button class="chip-btn' + (i === 0 ? ' is-on' : '') + '" data-cat="' + c.id + '">' + c.name + '</button>';
      }).join('') + '</div>' +
      '<div class="row stack" id="say-list"></div>' +
      '<div class="row" style="margin-top:8px">' +
      P.emoji.map(function (e) {
        return '<button class="chip-btn" data-emoji="' + e + '" style="font-size:16px">' + e + '</button>';
      }).join('') + '</div>';
    openSheet(html);

    var cur = 'suspect';
    var renderList = function () {
      var l = S.phrases.chat[cur];
      $('#say-list').innerHTML = l.map(function (s, i) {
        return '<button class="chip-btn wide" data-say="' + i + '">' + esc(s.replace('{N}', 'N')) + '</button>';
      }).join('');
      $$('#say-list [data-say]').forEach(function (b) {
        b.addEventListener('click', function () {
          var text = l[Number(b.dataset.say)];
          if (text.indexOf('{N}') >= 0) {
            pickSeatFor(text);
          } else {
            sayMine(text);
          }
        });
      });
    };
    renderList();
    $$('#sheet [data-cat]').forEach(function (b) {
      b.addEventListener('click', function () {
        cur = b.dataset.cat;
        $$('#sheet [data-cat]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        renderList();
      });
    });
    $$('#sheet [data-emoji]').forEach(function (b) {
      b.addEventListener('click', function () { sayMine(b.dataset.emoji); });
    });
  }

  function pickSeatFor(template) {
    openSheet('<div class="sheet-handle"></div><h3>누구를 말할까요?</h3>' +
      '<p class="sub">' + esc(template.replace('{N}', 'N')) + '</p>' +
      '<div class="seat-picker">' + seatOrder().map(function (s) {
        return '<button class="seat-pick" data-t="' + s + '">' +
          avatarSVG(S.animals[s], G.maskOf(S.match, s).colorHex, null) +
          '<span>' + s + '번</span></button>';
      }).join('') + '</div>');
    $$('#sheet .seat-pick').forEach(function (b) {
      b.addEventListener('click', function () {
        sayMine(template.replace('{N}', b.dataset.t + '번'));
      });
    });
  }

  function sayMine(text) {
    closeSheet();
    S.lastChatAt = Date.now();
    S.metrics.messages++;
    bubbleFor(S.mySeat, text);
    renderChatActions();
    setTimeout(function () { renderChatActions(); }, 4700 / S.speed);
  }

  function openAccuseSheet() {
    openSheet('<div class="sheet-handle"></div><h3>고발</h3>' +
      '<p class="sub">지금 가장 수상한 사람 한 명 (투표는 마지막에)</p>' +
      '<div class="seat-picker">' + seatOrder().map(function (s) {
        return '<button class="seat-pick" data-t="' + s + '"' + (s === S.mySeat ? ' disabled' : '') + '>' +
          avatarSVG(S.animals[s], G.maskOf(S.match, s).colorHex, null) +
          '<span>' + s + '번 ' + animalName(S.animals[s]) + '</span></button>';
      }).join('') + '</div>');
    $$('#sheet .seat-pick').forEach(function (b) {
      b.addEventListener('click', function () {
        var t = Number(b.dataset.t);
        closeSheet();
        S.accusedThisRound = true;
        addAccusation(S.round, S.mySeat, t);
        bubbleFor(S.mySeat, t + '번이 수상해요!', 'sys');
        renderChatActions();
      });
    });
  }

  // ---------------------------------------------------------------- 최후 변론
  async function bestArgumentPhase() {
    var counts = S.accuseCount;
    var best = -1, seat = null;
    Object.keys(counts).forEach(function (s) {
      if (counts[s] > best) { best = counts[s]; seat = Number(s); }
    });
    if (!seat) { return; }
    setPhase('최후 변론', '가장 많이 지목된 사람');
    var isMe = seat === S.mySeat;
    var text;
    if (isMe) {
      text = await pickDefense(seat);
    } else {
      text = AI.planDefense(S.agents[seat], S.match, S.rand, S.phrases);
    }
    bubbleFor(seat, text, '');
    await new Promise(function (resolve) {
      openModal(
        '<div class="center-text">' +
        '<p class="dim small">최후 변론</p>' +
        '<div style="width:96px;height:96px;margin:8px auto">' +
        avatarSVG(S.animals[seat], G.maskOf(S.match, seat).colorHex, G.maskOf(S.match, seat).prop) + '</div>' +
        '<h2>' + seat + '번 ' + animalName(S.animals[seat]) + '</h2>' +
        '<p class="lead">고발 ' + best + '표를 받았습니다</p>' +
        '<div class="chip-btn wide" style="margin-top:12px;background:#fdf8ee;color:#241f2e;font-size:13.5px">“' + esc(text) + '”</div>' +
        '</div>' +
        '<button class="btn primary" id="defense-ok" style="margin-top:14px"><span class="btn-main">최종 투표로</span></button>',
        { locked: true }
      );
      $('#defense-ok').addEventListener('click', function () { closeModal(); resolve(); });
      setTimeout(function () { closeModal(); resolve(); }, 9000);
    });
  }

  function pickDefense(seat) {
    return new Promise(function (resolve) {
      var opts = ['저 진짜예요', '제 카드는 꽝이었어요', seat + '번은 범인 아니에요'];
      openSheet('<div class="sheet-handle"></div><h3>최후 변론</h3>' +
        '<p class="sub">가장 많이 지목됐어요. 한마디 하세요</p>' +
        '<div class="row stack">' + opts.map(function (t, i) {
          return '<button class="chip-btn wide tall" data-d="' + i + '">“' + esc(t) + '”</button>';
        }).join('') + '</div>', { locked: true });
      $$('#sheet [data-d]').forEach(function (b) {
        b.addEventListener('click', function () {
          closeSheet();
          resolve(opts[Number(b.dataset.d)]);
        });
      });
      setTimeout(function () {
        if (document.body.contains($('#sheet [data-d]'))) { closeSheet(); resolve(opts[0]); }
      }, 8000);
    });
  }

  // ---------------------------------------------------------------- 최종 투표
  function finalVotePhase() {
    return new Promise(function (resolve) {
      setPhase('최종 투표', '한 명에게');
      Timer.start(15000);
      var html = '<div class="sheet-handle"></div><h3>최종 투표</h3>' +
        '<p class="sub">범인이라고 생각하는 한 명에게 투표하세요</p>' +
        '<div class="seat-picker">' + seatOrder().map(function (s) {
          return '<button class="seat-pick" data-v="' + s + '"' + (s === S.mySeat ? ' disabled' : '') + '>' +
            avatarSVG(S.animals[s], G.maskOf(S.match, s).colorHex, null) +
            '<span>' + s + '번 ' + animalName(S.animals[s]) + '</span></button>';
        }).join('') + '</div>' +
        '<button class="btn primary" id="vote-go" style="margin-top:12px" disabled><span class="btn-main">투표하기</span></button>';
      openSheet(html, { locked: true });
      var sel = null;
      $$('#sheet [data-v]').forEach(function (b) {
        b.addEventListener('click', function () {
          sel = Number(b.dataset.v);
          $$('#sheet [data-v]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
          $('#vote-go').disabled = false;
        });
      });
      var done = false;
      var finish = function (target) {
        if (done) { return; }
        done = true;
        closeSheet();
        Timer.stop();
        S.votes[S.mySeat] = target;
        resolve(castVotes());
      };
      $('#vote-go').addEventListener('click', function () { if (sel) { finish(sel); } });
      setTimeout(function () {
        var opts = [1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== S.mySeat; });
        finish(sel || opts[Math.floor(Math.random() * opts.length)]);
      }, 15000);
    });
  }

  function castVotes() {
    for (var s = 1; s <= 8; s++) {
      if (s === S.mySeat) { continue; }
      S.votes[s] = AI.chooseVote(S.agents[s], S.match, S.rand);
    }
    var verdict = G.resolveFinalVote(S.match, S.votes, S.rand);
    return verdict;
  }

  // ---------------------------------------------------------------- 판결
  function verdictPhase(verdict) {
    return new Promise(function (resolve) {
      setPhase('판결', '최종 투표 결과');
      var match = S.match;
      var rows = seatOrder().map(function (s) {
        var cnt = verdict.counts[s] || 0;
        var isTop = verdict.top.indexOf(s) !== -1;
        return '<div class="vote-row' + (isTop ? ' is-top' : '') + (s === S.mySeat ? ' is-me' : '') + '" data-vrow="' + s + '">' +
          avatarSVG(S.animals[s], G.maskOf(match, s).colorHex, null) +
          '<span class="vr-name">' + s + '번 ' + animalName(S.animals[s]) +
          (s === S.mySeat ? '<span class="badge">나</span>' : '') + '</span>' +
          '<span class="vr-count">' + cnt + '표</span></div>';
      }).join('');
      var arrows = Object.keys(S.votes).map(Number).sort(function (a, b) { return a - b; }).map(function (s) {
        return '<span class="arrow-item' + (s === S.mySeat ? ' me' : '') + '">' + s + '번 → ' + S.votes[s] + '번</span>';
      }).join('');

      openModal(
        '<div class="center-text"><h2>최종 투표 결과</h2>' +
        '<p class="lead" id="verdict-line">' + (verdict.roulette ? '동점! 룰렛이 돌아갑니다' : '가장 많은 표를 받은 사람은…') + '</p></div>' +
        '<div class="vote-rows" id="verdict-rows">' + rows + '</div>' +
        '<h4 style="font-size:12.5px;color:#f5d98a;margin:6px 0 6px">누가 누구에게</h4>' +
        '<div class="arrow-grid">' + arrows + '</div>' +
        '<button class="btn primary" id="verdict-go" style="margin-top:14px" disabled>' +
        '<span class="btn-main">계속</span></button>',
        { locked: true, full: true }
      );

      var pick = function (seat) {
        $$('.vote-row').forEach(function (r) {
          r.classList.toggle('is-picked', Number(r.dataset.vrow) === seat);
        });
      };

      if (verdict.roulette) {
        var i = 0;
        var spin = setInterval(function () {
          pick(verdict.top[i % verdict.top.length]);
          i++;
        }, 140);
        setTimeout(function () {
          clearInterval(spin);
          pick(verdict.picked);
          $('#verdict-line').textContent = verdict.picked + '번이 룰렛에 걸렸습니다';
          $('#verdict-go').disabled = false;
        }, 1700);
      } else {
        pick(verdict.picked);
        $('#verdict-line').textContent = verdict.picked + '번이 최종 지목되었습니다';
        $('#verdict-go').disabled = false;
      }

      var done = false;
      var finish = function () {
        if (done) { return; }
        done = true;
        closeModal();
        resolve();
      };
      $('#verdict-go').addEventListener('click', finish);
      setTimeout(finish, 12000);
    });
  }

  // ---------------------------------------------------------------- 감별
  function humanness() {
    var rt = S.metrics.responseTimes;
    var score = 0.46;
    if (rt.length) {
      var mean = rt.reduce(function (a, b) { return a + b; }, 0) / rt.length;
      var varc = Math.sqrt(rt.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / rt.length);
      if (mean > 1400) { score += 0.12; }
      if (mean / Math.max(1, varc) < 1.6) { score += 0.1; }
      if (varc > 900) { score += 0.08; }
    }
    if (S.metrics.messages >= 2 && S.metrics.messages <= 6) { score += 0.1; }
    if (S.metrics.messages > 7) { score -= 0.06; }
    if (S.votes[S.mySeat] === S.match.culpritSeat) { score -= 0.05; }
    return G.clamp(score, 0.08, 0.92);
  }

  function detectionPhase() {
    return new Promise(function (resolve) {
      setPhase('사람 / AI 감별', '정체는 아직 비밀');
      Timer.start(20000);
      var hum = humanness();
      // AI끼리, 그리고 AI가 나를 어떻게 볼지 미리 계산해 둔다
      S.tagMatrix = {};
      for (var s = 1; s <= 8; s++) {
        if (s === S.mySeat) { continue; }
        S.tagMatrix[s] = {};
        for (var t = 1; t <= 8; t++) {
          if (t === s) { continue; }
          S.tagMatrix[s][t] = (t === S.mySeat)
            ? AI.judgeHuman(S.agents[s], hum, S.rand)
            : AI.judgeAi(S.agents[s], t, S.rand);
        }
      }

      var html = '<div class="sheet-handle"></div><h3>사람 / AI 감별</h3>' +
        '<p class="sub">7명의 정체를 맞혀 보세요. 맞히면 +1, 틀리면 −1, 모름은 0점</p>' +
        '<div class="row" style="justify-content:flex-end;margin-bottom:6px">' +
        '<button class="chip-btn" id="all-unknown">모두 모름</button></div>' +
        '<div class="vote-rows" id="detect-list">' + seatOrder().filter(function (s) { return s !== S.mySeat; }).map(function (s) {
          return '<div class="vote-row" data-row="' + s + '">' +
            avatarSVG(S.animals[s], G.maskOf(S.match, s).colorHex, null) +
            '<span class="vr-name">' + s + '번 ' + animalName(S.animals[s]) + '</span>' +
            '<span class="row" style="gap:4px">' +
            '<button class="chip-btn" data-t="' + s + '" data-v="human">사람</button>' +
            '<button class="chip-btn" data-t="' + s + '" data-v="ai">AI</button>' +
            '<button class="chip-btn is-on" data-t="' + s + '" data-v="unknown">모름</button>' +
            '</span></div>';
        }).join('') + '</div>' +
        '<button class="btn primary" id="detect-go" style="margin-top:10px"><span class="btn-main">제출하고 판결 보기</span></button>';
      openSheet(html, { locked: true });

      $$('#sheet [data-t]').forEach(function (b) {
        b.addEventListener('click', function () {
          var seat = b.dataset.t;
          S.tags[seat] = b.dataset.v;
          $$('#sheet [data-t="' + seat + '"]').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        });
      });
      $('#all-unknown').addEventListener('click', function () {
        seatOrder().forEach(function (s) { if (s !== S.mySeat) { S.tags[s] = 'unknown'; } });
        $$('#sheet [data-t]').forEach(function (x) { x.classList.toggle('is-on', x.dataset.v === 'unknown'); });
      });
      var done = false;
      var finish = function () {
        if (done) { return; }
        done = true;
        closeSheet();
        Timer.stop();
        resolve();
      };
      $('#detect-go').addEventListener('click', finish);
      setTimeout(finish, 20000);
    });
  }

  // ---------------------------------------------------------------- 정체 공개
  function revealPhase(verdict) {
    return new Promise(function (resolve) {
      setPhase('정체 공개', '가면을 벗습니다');
      var order = seatOrder();
      var cells = order.map(function (s) {
        return '<div class="reveal-cell" data-c="' + s + '" id="rc-' + s + '">' +
          avatarSVG(S.animals[s], G.maskOf(S.match, s).colorHex, G.maskOf(S.match, s).prop) +
          '<span class="rc-name">' + s + '번 ' + animalName(S.animals[s]) + '</span>' +
          '<span class="rc-tag">?</span>' +
          '<span class="rc-say"></span>' +
          '</div>';
      }).join('');
      openModal(
        '<div class="center-text"><h2>정체 공개</h2>' +
        '<p class="lead">한 명씩 가면이 벗겨집니다</p></div>' +
        '<div class="reveal-grid">' + cells + '</div>' +
        '<div class="center-text"><p class="small dim" id="reveal-line">…</p></div>' +
        '<button class="btn primary" id="reveal-skip" style="margin-top:10px"><span class="btn-main">결과 보기</span></button>',
        { locked: true }
      );

      var i = 0;
      var timer = null;
      var open = function (seat) {
        var cell = $('#rc-' + seat);
        if (!cell) { return; }
        var role = S.match.roles[seat];
        var isHuman = seat === S.mySeat;
        cell.classList.add('open', isHuman ? 'human' : 'ai');
        if (role === 'culprit') { cell.classList.add('culprit'); }
        cell.querySelector('.rc-tag').textContent =
          (role === 'culprit' ? '범인' : role === 'accomplice' ? '공범' : '탐정');
        cell.querySelector('.rc-say').textContent = isHuman
          ? S.phrases.reveal.human
          : S.phrases.reveal.ai;
        $('#reveal-line').textContent = seat + '번 ' + animalName(S.animals[seat]) + ' · ' +
          (role === 'culprit' ? '범인' : role === 'accomplice' ? '공범' : '탐정') + ' · ' +
          (isHuman ? '사람' : 'AI');
        haptic(10);
      };
      var step = function () {
        if (i >= order.length) { clearInterval(timer); return; }
        open(order[i]);
        i++;
      };
      step();
      timer = setInterval(step, 2000 / S.speed);
      var done = false;
      var finish = function () {
        if (done) { return; }
        done = true;
        clearInterval(timer);
        order.forEach(function (s) { open(s); });
        setTimeout(function () { closeModal(); resolve(); }, 900 / S.speed);
      };
      $('#reveal-skip').addEventListener('click', finish);
      setTimeout(finish, (order.length * 2000 + 2500) / S.speed);
    });
  }

  // ---------------------------------------------------------------- 결과
  function showResult(verdict) {
    S.gameOver = true;
    var match = S.match;
    S.tagMatrix = S.tagMatrix || {};
    S.tagMatrix[S.mySeat] = S.tags || {};
    var scored = G.scoreMatch(match, S.votes, { matrix: S.tagMatrix }, S.rand);
    var mine = scored.seatScore[S.mySeat];
    var myRole = match.roles[S.mySeat];
    var titleId = G.titleFor({
      role: myRole,
      total: mine.total,
      verdict: verdict,
      detection: scored.detection,
      lines: mine.lines,
      chatCount: S.metrics.messages,
      votedCulprit: S.votes[S.mySeat] === match.culpritSeat
    });
    var titleName = S.phrases.titles[titleId] || '평범한 마스크';

    S.total.games = (S.total.games || 0) + 1;
    S.total.score = (S.total.score || 0) + mine.total;
    saveTotal();

    var win = verdict.detectiveWin;
    var hero = win
      ? (myRole === 'culprit' ? '🤖' : '🕵️')
      : (myRole === 'culprit' ? '🎭' : '💨');
    var headline = win ? S.phrases.verdict.detectiveWin : S.phrases.verdict.culpritWin;
    var sub = win
      ? (verdict.roulette ? '동점 룰렛 끝에 ' + verdict.picked + '번이 지목됐어요' : verdict.picked + '번이 최종 지목됐어요')
      : verdict.top.length > 1
        ? '동점 룰렛에서 ' + verdict.picked + '번이 걸렸지만 범인이 아니었어요'
        : verdict.picked + '번이 지목됐지만 범인은 ' + match.culpritSeat + '번이었어요';

    var ranking = Object.keys(scored.seatScore)
      .map(function (k) { return { seat: Number(k), total: scored.seatScore[k].total }; })
      .sort(function (a, b) { return b.total - a.total; });

    var rankRows = ranking.slice(0, 8).map(function (r, i) {
      var role = match.roles[r.seat];
      return '<div class="score-row' + (r.seat === S.mySeat ? ' is-me' : '') + '">' +
        '<span class="rank-badge">' + (i + 1) + '</span>' +
        avatarSVG(S.animals[r.seat], G.maskOf(match, r.seat).colorHex, null) +
        '<span class="sr-name">' + r.seat + '번 ' + animalName(S.animals[r.seat]) +
        (role === 'culprit' ? '<span class="badge red">범인</span>' : role === 'accomplice' ? '<span class="badge">공범</span>' : '') +
        (r.seat === S.mySeat ? '<span class="badge">나</span>' : '') + '</span>' +
        '<span class="sr-pts' + (r.total < 0 ? ' neg' : '') + '">' + (r.total > 0 ? '+' : '') + r.total + '</span>' +
        '</div>';
    }).join('');

    var lies = [];
    match.rounds.forEach(function (rd) {
      rd.testimonies.forEach(function (t) {
        if (t.mode === 'lie') {
          lies.push({ round: rd.round, seat: t.seat, text: testimonyText(t) });
        }
      });
    });
    var lieHtml = lies.length
      ? lies.map(function (l) {
        return '<div class="liar-item"><b>' + l.round + 'R · ' + l.seat + '번 ' + animalName(S.animals[l.seat]) + '</b><br>' +
          esc(l.text) + ' <span class="stamp">거짓말</span></div>';
      }).join('')
      : '<p class="muted">이번 판에는 아무도 거짓말을 하지 않았어요.</p>';

    var detectLine = '감별 ' + scored.detection.correct + '개 맞힘 · ' + scored.detection.wrong + '개 틀림' +
      (scored.detection.disguise ? ' · 변장 보너스 +' + scored.detection.disguise : '');

    openModal(
      '<div class="result-hero">' +
      '<div class="rh-emoji">' + hero + '</div>' +
      '<h2>' + headline + '</h2>' +
      '<p class="rh-sub">' + sub + '</p>' +
      '</div>' +
      '<div class="my-score">' +
      '<div><div class="ms-label">내 점수 · ' + titleName + '</div>' +
      '<div class="small dim">' + detectLine + '</div></div>' +
      '<div class="ms-num">' + (mine.total > 0 ? '+' : '') + mine.total + '</div>' +
      '</div>' +
      '<div class="center-text"><span class="title-chip">' + titleName + '</span></div>' +
      '<div class="score-list">' + rankRows + '</div>' +
      '<div class="muted small" style="text-align:center;margin-bottom:6px">방 누적 ' + S.total.games + '판 · ' + S.total.score + '점</div>' +
      '<h4 style="font-size:13px;color:#f5d98a;margin:14px 0 2px">거짓말 다시보기</h4>' +
      '<div class="liar-list">' + lieHtml + '</div>' +
      '<div class="result-actions">' +
      '<button class="btn primary" id="again"><span class="btn-main">한 판 더</span><span class="btn-sub">같은 캐릭터로 바로</span></button>' +
      '<div class="row" style="margin-top:8px">' +
      '<button class="btn ghost slim" id="to-lobby" style="flex:1"><span class="btn-main" style="font-size:14px">대기실</span></button>' +
      '<button class="btn ghost slim" id="to-title" style="flex:1"><span class="btn-main" style="font-size:14px">나가기</span></button>' +
      '</div></div>',
      { locked: true, full: true }
    );
    $('#again').addEventListener('click', function () {
      closeModal();
      startGame();
    });
    $('#to-lobby').addEventListener('click', function () {
      closeModal();
      enterLobby();
    });
    $('#to-title').addEventListener('click', function () {
      closeModal();
      showScreen('title');
    });
    setPhase('결과', '한 판 끝');
  }

  // ---------------------------------------------------------------- 시트/모달
  var sheetLocked = false;
  function openSheet(html, opts) {
    opts = opts || {};
    sheetLocked = !!opts.locked;
    $('#sheet').innerHTML = html;
    $('#sheet-wrap').classList.add('is-open');
    $('#sheet-wrap').setAttribute('aria-hidden', 'false');
  }
  function closeSheet() {
    if (sheetLocked) { sheetLocked = false; }
    $('#sheet-wrap').classList.remove('is-open');
    $('#sheet-wrap').setAttribute('aria-hidden', 'true');
  }
  var modalLocked = false;
  function openModal(html, opts) {
    opts = opts || {};
    modalLocked = !!opts.locked;
    $('#modal').innerHTML = html;
    $('#modal').classList.toggle('full', !!opts.full);
    $('#modal-wrap').classList.add('is-open');
    $('#modal-wrap').setAttribute('aria-hidden', 'false');
    $$('#modal [data-close]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!modalLocked) { closeModal(); }
      });
    });
  }
  function closeModal() {
    $('#modal-wrap').classList.remove('is-open');
    $('#modal-wrap').setAttribute('aria-hidden', 'true');
    modalLocked = false;
  }

  // ---------------------------------------------------------------- 기타 UI
  function wireGlobal() {
    $('#sheet-wrap').addEventListener('click', function (e) {
      if (e.target.dataset.close && !sheetLocked) { closeSheet(); }
    });
    $$('#board-tabs b').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        S.boardRound = Number(b.dataset.r);
        renderBoard();
      });
    });
    $('#board').addEventListener('click', showFullBoard);
    $('#btn-menu').addEventListener('click', showMenu);
    $('#btn-myrole').addEventListener('click', showRole);
    $('#mycard').addEventListener('click', function () {
      if (S.myCard) { renderMyCard(S.myCard, !$('#mycard').classList.contains('is-open')); }
    });
  }

  function showFullBoard() {
    var html = '<button class="icon-btn close-x" data-close>✕</button><h2>증언 보드</h2>' +
      '<p class="lead">라운드별 증언을 다시 봅니다</p><div class="board-rows">' +
      S.match.rounds.map(function (rd) {
        if (!rd.testimonies.length) { return ''; }
        return '<div class="board-round"><h4>라운드 ' + rd.round + '</h4>' +
          rd.testimonies.map(function (t) {
            var text = testimonyText(t) || '…';
            var lie = t.mode === 'lie';
            var showLie = lie && S.gameOver;
            return '<div class="board-item' + (showLie ? ' lie' : '') + '">' +
              '<span class="bi-who">' + t.seat + '번</span>' +
              '<span class="bi-text">' + esc(text) + (showLie ? ' <span class="stamp">거짓말</span>' : '') + '</span></div>';
          }).join('') + '</div>';
      }).join('') + '</div>';
    openModal(html);
  }

  function showRole() {
    var match = S.match;
    if (!match) { return; }
    var mask = G.maskOf(match, S.mySeat);
    var role = match.roles[S.mySeat];
    var roleName = role === 'culprit' ? '범인' : role === 'accomplice' ? '공범' : '탐정';
    var extra = role === 'accomplice'
      ? '<p class="small dim" style="margin-top:6px">공범: ' + match.culpritSeat + '번 ' + animalName(S.animals[match.culpritSeat]) + '</p>'
      : '';
    openModal('<button class="icon-btn close-x" data-close>✕</button>' +
      '<div class="center-text">' +
      '<div style="width:110px;height:110px;margin:6px auto">' +
      avatarSVG(S.animals[S.mySeat], mask.colorHex, mask.prop) + '</div>' +
      '<h2>' + S.mySeat + '번 ' + animalName(S.animals[S.mySeat]) + '</h2>' +
      '<p class="lead">' + mask.colorName + ' 망토 · ' + mask.propName + '</p>' +
      '<p style="margin-top:8px"><span class="title-chip">' + roleName + '</span></p>' + extra +
      '</div><button class="btn ghost" data-close style="margin-top:14px"><span class="btn-main">닫기</span></button>');
  }

  function showMenu() {
    openModal('<button class="icon-btn close-x" data-close>✕</button><h2>메뉴</h2>' +
      '<div class="row stack" style="margin-top:12px">' +
      '<button class="chip-btn wide tall" id="m-rules">규칙 보기</button>' +
      '<button class="chip-btn wide tall" id="m-speed">빠르게 진행 ' + (S.speed > 1 ? '끄기' : '켜기') + '</button>' +
      '<button class="chip-btn wide tall" id="m-board">증언 보드 전체</button>' +
      '<button class="chip-btn wide tall" id="m-quit">나가기</button>' +
      '</div>');
    $('#m-rules').addEventListener('click', showRules);
    $('#m-speed').addEventListener('click', function () {
      S.speed = S.speed > 1 ? 1 : 2.5;
      closeModal();
      showToast(S.speed > 1 ? '빠르게 진행합니다' : '보통 속도로 돌아왔습니다');
    });
    $('#m-board').addEventListener('click', showFullBoard);
    $('#m-quit').addEventListener('click', function () {
      closeModal();
      showScreen('title');
    });
  }

  // ---------------------------------------------------------------- 부팅
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

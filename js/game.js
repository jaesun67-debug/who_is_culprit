/* 범인은 누굴까? — 규칙 엔진
 * 브라우저(전역 GameEngine)와 Node(sim)에서 같이 쓴다. DOM 의존 없음.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.GameEngine = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SEATS = 8;

  var COLORS = [
    { id: 'red', name: '빨강', hex: '#E0453F' },
    { id: 'blue', name: '파랑', hex: '#2F6FE0' },
    { id: 'green', name: '초록', hex: '#2FA35A' },
    { id: 'yellow', name: '노랑', hex: '#E8B52A' }
  ];
  var PROPS = [
    { id: 'hat', name: '모자' },
    { id: 'ribbon', name: '리본' },
    { id: 'glasses', name: '안경' },
    { id: 'cane', name: '지팡이' }
  ];
  var CASES = [
    { id: 'cake', name: '케이크 도둑', detail: '냉장고에 넣어 둔 케이크가 사라졌다' },
    { id: 'crown', name: '가면무도회 왕관 분실', detail: '무도회 왕관이 사라졌다' },
    { id: 'diary', name: '일기장 흔적', detail: '누가 일기장을 읽고 페이지를 찢었다' },
    { id: 'lunch', name: '도시락 실종', detail: '탕비실 도시락이 자취를 감췄다' },
    { id: 'pearl', name: '진주 목걸이 분실', detail: '진주 목걸이가 감쪽같이 사라졌다' }
  ];

  var COLOR_BY_ID = {}; COLORS.forEach(function (c) { COLOR_BY_ID[c.id] = c; });
  var PROP_BY_ID = {}; PROPS.forEach(function (p) { PROP_BY_ID[p.id] = p; });

  // ---------- 작은 도구들 ----------
  function makeRng(seed) {
    var s = (seed >>> 0) || 0x9e3779b9;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }
  function shuffle(arr, rand) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function pick(arr, rand) { return arr[Math.floor(rand() * arr.length)]; }
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function isNear(a, b) { var d = Math.abs(a - b); return d === 1 || d === SEATS - 1; }

  function colorName(id) { return (COLOR_BY_ID[id] || {}).name || id; }
  function propName(id) { return (PROP_BY_ID[id] || {}).name || id; }

  // 받침에 따라 조사를 붙인다 (모자를 / 안경을, 판다가 / 곰이)
  function hasBatchim(word) {
    var c = String(word).charCodeAt(String(word).length - 1);
    if (c < 0xAC00 || c > 0xD7A3) { return false; }
    return (c - 0xAC00) % 28 !== 0;
  }
  function josa(word, withBatchim, withoutBatchim) {
    return word + (hasBatchim(word) ? withBatchim : withoutBatchim);
  }
  function roJosa(word) {
    var c = String(word).charCodeAt(String(word).length - 1);
    var jong = (c >= 0xAC00 && c <= 0xD7A3) ? (c - 0xAC00) % 28 : 0;
    if (jong === 0) { return word + '로'; }
    if (jong === 8) { return word + '로'; }
    return word + '으로';
  }

  // ---------- 가면 배정 (번호 1~8, 망토 4색×2, 소품 4종×2, 8조합 모두 다름) ----------
  function buildMasks(rand) {
    for (var attempt = 0; attempt < 4000; attempt++) {
      var colors = shuffle(COLORS.map(function (c) { return c.id; })
        .concat(COLORS.map(function (c) { return c.id; })), rand);
      var props = shuffle(PROPS.map(function (p) { return p.id; })
        .concat(PROPS.map(function (p) { return p.id; })), rand);
      var pairs = colors.map(function (c, i) { return c + '|' + props[i]; });
      var uniq = {};
      var ok = true;
      pairs.forEach(function (p) { if (uniq[p]) { ok = false; } uniq[p] = 1; });
      if (!ok) { continue; }
      var usedColor = {}, usedProp = {};
      return pairs.map(function (p, i) {
        var parts = p.split('|');
        usedColor[parts[0]] = (usedColor[parts[0]] || 0) + 1;
        usedProp[parts[1]] = (usedProp[parts[1]] || 0) + 1;
        return {
          seat: i + 1,
          color: parts[0], prop: parts[1],
          colorName: colorName(parts[0]), propName: propName(parts[1]),
          colorHex: (COLOR_BY_ID[parts[0]] || {}).hex || '#999'
        };
      });
    }
    throw new Error('가면 배정 실패');
  }

  function assignRoles(rand) {
    var order = shuffle([1, 2, 3, 4, 5, 6, 7, 8], rand);
    var roles = {};
    roles[order[0]] = 'culprit';
    roles[order[1]] = 'accomplice';
    for (var i = 2; i < order.length; i++) { roles[order[i]] = 'detective'; }
    return roles;
  }

  // ---------- 단서(증거) ----------
  function holds(pred, mask) {
    if (!pred || !mask) { return true; }
    switch (pred.t) {
      case 'notColor': return mask.color !== pred.v;
      case 'isColor': return mask.color === pred.v;
      case 'notProp': return mask.prop !== pred.v;
      case 'isProp': return mask.prop === pred.v;
      case 'parity': return (mask.seat % 2 === 1) === !!pred.odd;
      case 'range': return mask.seat >= pred.lo && mask.seat <= pred.hi;
      case 'notNear': return !isNear(mask.seat, pred.k);
      case 'isSeat': return mask.seat === pred.v;
      default: return true;
    }
  }

  function predText(pred) {
    switch (pred.t) {
      case 'notColor': return '범인은 ' + colorName(pred.v) + ' 망토가 아니다';
      case 'isColor': return '범인은 ' + colorName(pred.v) + ' 망토를 입었다';
      case 'notProp': return '범인은 ' + josa(propName(pred.v), '을', '를') + ' 쓰지 않았다';
      case 'isProp': return '범인은 ' + josa(propName(pred.v), '을', '를') + ' 썼다';
      case 'parity': return '범인의 번호는 ' + (pred.odd ? '홀수' : '짝수') + '다';
      case 'range': return '범인의 번호는 ' + pred.lo + '~' + pred.hi + '번이다';
      case 'notNear': return '범인은 ' + pred.k + '번의 양옆이 아니다';
      case 'isSeat': return '범인은 ' + pred.v + '번이다';
      default: return '알 수 없는 단서';
    }
  }

  function eliminatedSeats(pred, masks) {
    return masks.filter(function (m) { return !holds(pred, m); }).map(function (m) { return m.seat; });
  }
  function eliminatedCount(pred, masks) {
    var n = 0;
    masks.forEach(function (m) { if (!holds(pred, m)) { n++; } });
    return n;
  }

  function trueCluePool(culpritMask, masks) {
    var pool = [];
    COLORS.forEach(function (c) {
      if (c.id !== culpritMask.color) { pool.push({ t: 'notColor', v: c.id }); }
    });
    PROPS.forEach(function (p) {
      if (p.id !== culpritMask.prop) { pool.push({ t: 'notProp', v: p.id }); }
    });
    pool.push({ t: 'parity', odd: culpritMask.seat % 2 === 1 });
    pool.push({ t: 'range', lo: culpritMask.seat <= 4 ? 1 : 5, hi: culpritMask.seat <= 4 ? 4 : 8 });
    for (var k = 1; k <= SEATS; k++) {
      if (k !== culpritMask.seat && !isNear(k, culpritMask.seat)) { pool.push({ t: 'notNear', k: k }); }
    }
    return pool;
  }

  function makeRumor(culpritMask, rand) {
    var kind = pick(['isColor', 'isProp', 'parity', 'range', 'notColor', 'notProp'], rand);
    var pred;
    if (kind === 'isColor') { pred = { t: 'isColor', v: pick(COLORS, rand).id }; }
    else if (kind === 'isProp') { pred = { t: 'isProp', v: pick(PROPS, rand).id }; }
    else if (kind === 'parity') { pred = { t: 'parity', odd: rand() < 0.5 }; }
    else if (kind === 'range') { var lo = rand() < 0.5; pred = { t: 'range', lo: lo ? 1 : 5, hi: lo ? 4 : 8 }; }
    else if (kind === 'notColor') { pred = { t: 'notColor', v: pick(COLORS, rand).id }; }
    else { pred = { t: 'notProp', v: pick(PROPS, rand).id }; }
    // 50% 확률로 참 — 참이어야 하는데 아니면 참인 단서로 바꾼다
    var truth = holds(pred, culpritMask);
    if (rand() < 0.5) {
      // 참인 소문으로 만들기
      if (!truth) { pred = flip(pred); }
    } else {
      if (truth) { pred = flip(pred); }
    }
    return { pred: pred, truth: holds(pred, culpritMask) };
  }

  function flip(pred) {
    switch (pred.t) {
      case 'notColor': return { t: 'isColor', v: pred.v };
      case 'isColor': return { t: 'notColor', v: pred.v };
      case 'notProp': return { t: 'isProp', v: pred.v };
      case 'isProp': return { t: 'notProp', v: pred.v };
      case 'parity': return { t: 'parity', odd: !pred.odd };
      case 'range': return pred.lo === 1 ? { t: 'range', lo: 5, hi: 8 } : { t: 'range', lo: 1, hi: 4 };
      default: return pred;
    }
  }

  function cardId(round, idx) { return 'r' + round + 'c' + idx; }

  function buildDeck(roundNo, ctx, rand, usedBefore) {
    var masks = ctx.masks, culprit = ctx.culprit;
    var pool = trueCluePool(culprit, masks);
    var four = pool.filter(function (p) { return eliminatedCount(p, masks) >= 4; });
    var two = pool.filter(function (p) { return eliminatedCount(p, masks) < 4; });
    // 라운드 1은 4명 제외 단서 최대 2장 (설계상 1장)
    var fourCount = roundNo === 1 ? 1 : 2;
    var chosen = shuffle(four, rand).slice(0, fourCount)
      .concat(shuffle(two, rand).slice(0, 12 - fourCount));

    var cards = chosen.map(function (pred, i) {
      return { id: cardId(roundNo, i), type: 'clue', pred: pred, text: predText(pred), label: '진짜 단서' };
    });
    for (var r = 0; r < 4; r++) {
      var ru = makeRumor(culprit, rand);
      cards.push({
        id: cardId(roundNo, cards.length), type: 'rumor', pred: ru.pred, truth: ru.truth,
        text: '소문: ' + predText(ru.pred), label: '소문'
      });
    }
    for (var d = 0; d < 4; d++) {
      cards.push({ id: cardId(roundNo, cards.length), type: 'dud', text: '아무것도 찾지 못했다', label: '꽝' });
    }
    for (var m = 0; m < 2; m++) {
      cards.push({
        id: cardId(roundNo, cards.length), type: 'magnifier', label: '돋보기',
        text: '원하는 한 명의 이번 라운드 카드를 몰래 본다'
      });
    }
    for (var a = 0; a < 2; a++) {
      cards.push({
        id: cardId(roundNo, cards.length), type: 'alibi', label: '알리바이',
        text: '무작위 탐정 1명이 범인이 아님을 확인한다'
      });
    }
    return shuffle(cards, rand);
  }

  // 정직한 증언만 모으면 3라운드 안에 범인이 1명으로 좁혀지는지
  function honestSolvable(deals, masks, culpritSeat) {
    var cands = masks.map(function (m) { return m.seat; });
    deals.forEach(function (cards) {
      cards.forEach(function (card) {
        if (card && card.type === 'clue') {
          cands = cands.filter(function (seat) { return holds(card.pred, masks[seat - 1]); });
        }
      });
    });
    return cands.length === 1 && cands[0] === culpritSeat;
  }

  function createMatch(opts) {
    opts = opts || {};
    var seed = (opts.seed == null ? Math.floor(Math.random() * 4294967296) : opts.seed) >>> 0;
    var rand = makeRng(seed);
    var difficulty = opts.difficulty || 'normal';
    var masks = buildMasks(rand);
    var roles = assignRoles(rand);
    var culpritSeat = null, accompliceSeat = null;
    Object.keys(roles).forEach(function (s) {
      if (roles[s] === 'culprit') { culpritSeat = Number(s); }
      if (roles[s] === 'accomplice') { accompliceSeat = Number(s); }
    });
    var humanSeat = opts.humanSeat ? Number(opts.humanSeat) : (1 + Math.floor(rand() * SEATS));
    var caseItem = pick(CASES, rand);
    var ctx = { masks: masks, culprit: masks[culpritSeat - 1] };

    var rounds, attempts = 0, solvable = false;
    while (attempts < 80) {
      attempts++;
      rounds = [1, 2, 3].map(function (roundNo) {
        var deck = buildDeck(roundNo, ctx, rand, null);
        var order = shuffle([1, 2, 3, 4, 5, 6, 7, 8], rand);
        var cards = {};
        order.forEach(function (seat, idx) { cards[seat] = deck[idx]; });
        return { round: roundNo, cards: cards, remaining: deck.slice(SEATS), testimonies: [], accusations: [] };
      });
      solvable = honestSolvable(rounds.map(function (r) {
        return Object.keys(r.cards).map(function (s) { return r.cards[s]; });
      }), masks, culpritSeat);
      if (solvable) { break; }
    }

    var match = {
      seed: seed,
      difficulty: difficulty,
      caseItem: caseItem,
      masks: masks,
      roles: roles,
      culpritSeat: culpritSeat,
      accompliceSeat: accompliceSeat,
      humanSeat: humanSeat,
      rounds: rounds,
      solvable: solvable,
      deckAttempts: attempts,
      accusations: [],     // {round, from, target}
      votes: {},           // seat -> targetSeat
      detection: null,
      createdAt: Date.now()
    };
    return match;
  }

  function maskOf(match, seat) { return match.masks[seat - 1]; }
  function cardOf(match, roundNo, seat) { return match.rounds[roundNo - 1].cards[seat]; }

  // 알리바이 카드: 뽑은 사람이 아닌 탐정 1명을 무작위로 정한다
  function resolveAlibi(match, roundNo, seat, rand) {
    var card = cardOf(match, roundNo, seat);
    if (!card || card.type !== 'alibi') { return null; }
    if (card.alibiSeat) { return card.alibiSeat; }
    var candidates = [];
    for (var s = 1; s <= SEATS; s++) {
      if (s !== seat && match.roles[s] === 'detective') { candidates.push(s); }
    }
    if (!candidates.length) { candidates = [1, 2, 3, 4, 5, 6, 7, 8].filter(function (s) { return s !== seat; }); }
    card.alibiSeat = pick(candidates, rand);
    return card.alibiSeat;
  }

  function tallyVotes(votes) {
    var counts = {};
    for (var s = 1; s <= SEATS; s++) { counts[s] = 0; }
    Object.keys(votes).forEach(function (s) {
      var t = votes[s];
      if (t && counts[t] != null) { counts[t]++; }
    });
    var max = 0;
    Object.keys(counts).forEach(function (s) { if (counts[s] > max) { max = counts[s]; } });
    var top = Object.keys(counts).filter(function (s) { return counts[s] === max && max > 0; }).map(Number);
    return { counts: counts, max: max, top: top };
  }

  function resolveFinalVote(match, votes, rand) {
    var t = tallyVotes(votes);
    var picked = null, roulette = false;
    if (t.top.length === 1) { picked = t.top[0]; }
    else if (t.top.length > 1) { roulette = true; picked = pick(t.top, rand); }
    var detectiveWin = picked === match.culpritSeat;
    return {
      counts: t.counts, max: t.max, top: t.top,
      roulette: roulette, picked: picked, detectiveWin: detectiveWin
    };
  }

  // ---------- 점수 ----------
  function scoreMatch(match, votes, detection, rand) {
    rand = rand || makeRng(match.seed ^ 0x5bd1e995);
    var verdict = resolveFinalVote(match, votes, rand);
    var seatScore = {};
    for (var s = 1; s <= SEATS; s++) { seatScore[s] = { total: 0, lines: [] }; }

    function add(seat, pts, label) {
      if (!pts) { return; }
      seatScore[seat].total += pts;
      seatScore[seat].lines.push({ label: label, pts: pts });
    }

    if (verdict.detectiveWin) {
      for (var s2 = 1; s2 <= SEATS; s2++) {
        if (match.roles[s2] === 'detective') {
          add(s2, 3, '탐정팀 승리');
          if (votes[s2] === match.culpritSeat) { add(s2, 1, '범인에게 직접 투표'); }
        }
      }
    } else {
      add(match.culpritSeat, 5, '범인 승리');
      add(match.accompliceSeat, 3, '공범 생존');
      if ((verdict.counts[match.culpritSeat] || 0) === 0) { add(match.culpritSeat, 2, '한 표도 받지 않음'); }
    }

    // 범인이 아닌 탐정이 최다 득표 → 억울한 누명
    verdict.top.forEach(function (seat) {
      if (seat !== match.culpritSeat && match.roles[seat] === 'detective') { add(seat, -1, '억울한 누명'); }
    });

    // 사람/AI 감별 — 8명 모두 같은 규칙으로 채점한다
    var detect = { tagPoints: 0, correct: 0, wrong: 0, unknown: 0, disguise: 0, perSeat: {} };
    if (detection && detection.matrix) {
      for (var seat3 = 1; seat3 <= SEATS; seat3++) {
        var tags = detection.matrix[seat3] || {};
        var correct = 0, wrong = 0, unknown = 0;
        for (var t3 = 1; t3 <= SEATS; t3++) {
          if (t3 === seat3) { continue; }
          var tag = tags[t3];
          if (!tag || tag === 'unknown') { unknown++; continue; }
          var isAi = t3 !== match.humanSeat;
          if ((tag === 'ai') === isAi) { correct++; } else { wrong++; }
        }
        var disguise = 0;
        for (var t4 = 1; t4 <= SEATS; t4++) {
          if (t4 === seat3) { continue; }
          var judged = (detection.matrix[t4] || {})[seat3];
          if (!judged || judged === 'unknown') { continue; }
          var seatIsAi = seat3 !== match.humanSeat;
          if ((judged === 'ai') !== seatIsAi) { disguise++; }
        }
        var rec = { correct: correct, wrong: wrong, unknown: unknown, tagPoints: correct - wrong, disguise: disguise };
        detect.perSeat[seat3] = rec;
        add(seat3, rec.tagPoints, '사람/AI 감별');
        add(seat3, disguise, '변장 보너스');
      }
      detect.correct = detect.perSeat[match.humanSeat].correct;
      detect.wrong = detect.perSeat[match.humanSeat].wrong;
      detect.unknown = detect.perSeat[match.humanSeat].unknown;
      detect.tagPoints = detect.perSeat[match.humanSeat].tagPoints;
      detect.disguise = detect.perSeat[match.humanSeat].disguise;
    }

    return {
      verdict: verdict,
      seatScore: seatScore,
      detection: detect
    };
  }

  function titleFor(opts) {
    // opts: {role, total, verdict, detection, chatCount}
    var d = opts.detection || {};
    if (opts.role === 'culprit' && opts.verdict && !opts.verdict.detectiveWin) { return 'liar'; }
    if (opts.role === 'detective' && opts.verdict && opts.verdict.detectiveWin && opts.votedCulprit) { return 'ace'; }
    if ((d.correct || 0) >= 5) { return 'detector'; }
    if ((d.disguise || 0) >= 3) { return 'machine'; }
    if ((opts.lines || []).some(function (l) { return l.label === '억울한 누명'; })) { return 'unfair'; }
    if ((opts.chatCount || 0) <= 2) { return 'quiet'; }
    return 'usual';
  }

  return {
    SEATS: SEATS,
    COLORS: COLORS,
    PROPS: PROPS,
    CASES: CASES,
    makeRng: makeRng,
    shuffle: shuffle,
    pick: pick,
    clamp: clamp,
    isNear: isNear,
    colorName: colorName,
    propName: propName,
    josa: josa,
    roJosa: roJosa,
    buildMasks: buildMasks,
    assignRoles: assignRoles,
    holds: holds,
    predText: predText,
    eliminatedSeats: eliminatedSeats,
    eliminatedCount: eliminatedCount,
    trueCluePool: trueCluePool,
    buildDeck: buildDeck,
    honestSolvable: honestSolvable,
    createMatch: createMatch,
    maskOf: maskOf,
    cardOf: cardOf,
    resolveAlibi: resolveAlibi,
    tallyVotes: tallyVotes,
    resolveFinalVote: resolveFinalVote,
    scoreMatch: scoreMatch,
    titleFor: titleFor
  };
});

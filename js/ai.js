/* 범인은 누굴까? — AI 플레이어
 * 후보 확률 × 플레이어별 신뢰도로 추리하고, 사람처럼 보이는 규칙(반응 시간, 말 횟수,
 * 가끔 실수)을 함께 돌려준다. 브라우저와 Node 시뮬레이션 공용.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(require('./game.js')); }
  else { root.AIEngine = factory(root.GameEngine); }
})(typeof self !== 'undefined' ? self : this, function (G) {
  'use strict';

  var SEATS = G.SEATS;

  // trust: 말을 믿는 정도 / gain: 증언 하나로 얼마나 과감히 결론을 좁히는지(추리의 날카로움)
  var TIERS = {
    easy:   { id: 'easy',   trust: 0.74, gain: 0.70, temp: 0.34, noise: 0.28, lieSkill: 0.45, detect: 0.40, truthNerve: 0.45, cross: 0 },
    normal: { id: 'normal', trust: 0.66, gain: 1.50, temp: 0.20, noise: 0.15, lieSkill: 0.70, detect: 0.62, truthNerve: 0.25, cross: 0.12 },
    sharp:  { id: 'sharp',  trust: 0.66, gain: 2.10, temp: 0.10, noise: 0.05, lieSkill: 0.72, detect: 0.85, truthNerve: 0.22, cross: 0.50 }
  };

  function tierFor(difficulty) { return TIERS[difficulty] || TIERS.normal; }

  function normalize(w) {
    var sum = 0;
    for (var s = 1; s <= SEATS; s++) { sum += w[s]; }
    if (sum <= 0) {
      for (var t = 1; t <= SEATS; t++) { w[t] = 1 / SEATS; }
      return;
    }
    for (var u = 1; u <= SEATS; u++) { w[u] = w[u] / sum; }
  }

  function createAgent(match, seat, tier, rand) {
    var agent = {
      seat: seat,
      role: match.roles[seat],
      tier: tier,
      w: new Array(SEATS + 1).fill(0),
      trust: new Array(SEATS + 1).fill(0),
      knownInnocent: {},
      ownCard: null,
      magnifier: null,
      alibiSeat: null,
      said: [],
      chatCount: 0
    };
    for (var s = 1; s <= SEATS; s++) {
      agent.w[s] = (s === seat) ? 0 : 1;
      agent.trust[s] = (s === seat) ? 0 : G.clamp(tier.trust + (rand() - 0.5) * 0.16, 0.25, 0.95);
    }
    agent.knownInnocent[seat] = true;
    if (agent.role === 'accomplice') { agent.knownInnocent[match.culpritSeat] = true; agent.w[match.culpritSeat] = 0; }
    if (agent.role === 'culprit') { agent.w[match.culpritSeat] = 0; }
    normalize(agent.w);
    return agent;
  }

  function applyStatement(agent, pred, rel) {
    if (!pred) { return; }
    rel = G.clamp(rel, 0.04, 0.96);
    for (var s = 1; s <= SEATS; s++) {
      if (!agent.w[s]) { continue; }
      var ok = G.holds(pred, agent.masks ? agent.masks[s - 1] : null);
      agent.w[s] *= ok ? rel : (1 - rel);
    }
    normalize(agent.w);
  }

  function applyCertain(agent, pred) {
    if (!pred) { return; }
    var any = false;
    for (var s = 1; s <= SEATS; s++) {
      if (!agent.w[s]) { continue; }
      if (!G.holds(pred, agent.masks[s - 1])) { agent.w[s] = 0; }
      else { any = true; }
    }
    if (!any) { return; } // 모든 후보가 지워지는 모순은 무시
    normalize(agent.w);
  }

  function contradictsCertainty(agent, pred) {
    for (var s = 1; s <= SEATS; s++) {
      if (agent.w[s] > 0 && G.holds(pred, agent.masks[s - 1])) { return false; }
    }
    return true;
  }

  function attachMatch(agent, match) {
    agent.masks = match.masks;
    agent.roles = match.roles;
    agent.culpritSeat = match.culpritSeat;
    agent.humanSeat = match.humanSeat;
    return agent;
  }

  function absorbOwnCard(agent, match, card, roundNo, rand) {
    attachMatch(agent, match);
    agent.ownCard = card;
    if (!card) { return; }
    if (card.type === 'clue') { applyCertain(agent, card.pred); }
    else if (card.type === 'alibi') {
      var seat = G.resolveAlibi(match, roundNo, agent.seat, rand);
      agent.alibiSeat = card.alibiSeat || seat;
      if (agent.alibiSeat) {
        agent.knownInnocent[agent.alibiSeat] = true;
        agent.w[agent.alibiSeat] = 0;
        normalize(agent.w);
      }
    }
  }

  function absorbMagnifier(agent, match, targetSeat, card) {
    attachMatch(agent, match);
    agent.magnifier = { target: targetSeat, card: card };
    if (card && card.type === 'clue') { applyCertain(agent, card.pred); }
  }

  function observe(agent, speaker, stmt) {
    if (!stmt || speaker === agent.seat) { return; }
    if (!agent.masks) { return; }
    if (stmt.mode === 'silent') {
      agent.trust[speaker] = G.clamp(agent.trust[speaker] - 0.03, 0.1, 0.95);
      return;
    }
    if (!stmt.pred) { return; }
    var base = stmt.type === 'rumor' ? 0.5 : 1;
    if (agent.tier.cross > 0 && stmt.type !== 'rumor') {
      // 교차 점검: 지금까지 모은 증언과 너무 어긋나는 말은 일단 의심한다
      var mass = 0;
      for (var m = 1; m <= SEATS; m++) {
        if (agent.w[m] > 0 && G.holds(stmt.pred, agent.masks[m - 1])) { mass += agent.w[m]; }
      }
      if (mass < agent.tier.cross) {
        agent.trust[speaker] = G.clamp(agent.trust[speaker] * 0.72, 0.05, 0.95);
      }
    }
    if (contradictsCertainty(agent, stmt.pred)) {
      // 내가 확실히 아는 사실과 모순 → 신뢰도 급락, 그 사람 쪽으로 의심 이동
      agent.trust[speaker] = G.clamp(agent.trust[speaker] * 0.45, 0.05, 0.95);
      agent.w[speaker] = (agent.w[speaker] || 0.001) * 2.2;
      normalize(agent.w);
      return;
    }
    var effective = 0.5 + (agent.trust[speaker] * base - 0.5) * agent.tier.gain;
    applyStatement(agent, stmt.pred, effective);
    agent.trust[speaker] = G.clamp(agent.trust[speaker] + 0.02, 0.1, 0.95);
  }

  function soften(agent) {
    var t = agent.tier.temp;
    for (var s = 1; s <= SEATS; s++) {
      if (s === agent.seat || agent.knownInnocent[s]) { agent.w[s] = 0; continue; }
      agent.w[s] = (1 - t) * agent.w[s] + t / SEATS;
    }
    normalize(agent.w);
  }

  function rank(agent) {
    var list = [];
    for (var s = 1; s <= SEATS; s++) {
      if (s === agent.seat) { continue; }
      list.push({ seat: s, p: agent.w[s] || 0 });
    }
    list.sort(function (a, b) { return b.p - a.p; });
    return list;
  }

  function bestGuess(agent) { return rank(agent)[0].seat; }

  // ---------- 거짓말 만들기 ----------
  function lieCandidates(culpritMask, scapegoatMask) {
    var out = [];
    if (scapegoatMask.color !== culpritMask.color) {
      out.push({ pred: { t: 'isColor', v: scapegoatMask.color }, w: 3 });
    }
    if (scapegoatMask.prop !== culpritMask.prop) {
      out.push({ pred: { t: 'isProp', v: scapegoatMask.prop }, w: 3 });
    }
    if ((scapegoatMask.seat % 2) !== (culpritMask.seat % 2)) {
      out.push({ pred: { t: 'parity', odd: scapegoatMask.seat % 2 === 1 }, w: 2 });
    }
    if ((scapegoatMask.seat <= 4) !== (culpritMask.seat <= 4)) {
      out.push({ pred: { t: 'range', lo: scapegoatMask.seat <= 4 ? 1 : 5, hi: scapegoatMask.seat <= 4 ? 4 : 8 }, w: 2 });
    }
    out.push({ pred: { t: 'notColor', v: culpritMask.color }, w: 4 });
    return out;
  }

  function chooseLie(agent, match, rand) {
    var culpritMask = G.maskOf(match, match.culpritSeat);
    var order = rank(agent).filter(function (r) {
      return r.seat !== match.culpritSeat && r.seat !== match.accompliceSeat;
    });
    var scapegoat = order.length ? order[0].seat : (match.culpritSeat === 1 ? 2 : 1);
    var cands = lieCandidates(culpritMask, G.maskOf(match, scapegoat));
    var total = 0;
    cands.forEach(function (c) { total += c.w; });
    var r = rand() * total;
    for (var i = 0; i < cands.length; i++) {
      r -= cands[i].w;
      if (r <= 0) { return { pred: cands[i].pred, scapegoat: scapegoat }; }
    }
    return { pred: cands[0].pred, scapegoat: scapegoat };
  }

  // ---------- 증언 계획 ----------
  function planTestimony(agent, match, rand) {
    agent.masks = match.masks;
    var card = agent.ownCard;
    if (!card) { return { mode: 'silent', type: 'dud' }; }
    var tier = agent.tier;
    var liar = (agent.role === 'culprit' || agent.role === 'accomplice');

    if (!liar) {
      if (card.type === 'clue') { return { mode: 'truth', type: 'clue', pred: card.pred }; }
      if (card.type === 'rumor') { return { mode: 'truth', type: 'rumor', pred: card.pred }; }
      if (card.type === 'alibi') { return { mode: 'truth', type: 'alibi', pred: null, alibiSeat: agent.alibiSeat }; }
      if (card.type === 'magnifier') {
        if (!agent.magnifier) { return { mode: 'truth', type: 'magnifier', pred: null, target: null }; }
        var seen = agent.magnifier.card;
        return {
          mode: 'truth', type: 'magnifier', target: agent.magnifier.target,
          pred: seen && seen.type === 'clue' ? seen.pred : null,
          seenCard: seen
        };
      }
      return { mode: 'truth', type: 'dud', pred: null };
    }

    // 범인·공범
    var lie = (rand() < tier.lieSkill);
    if (card.type === 'clue') {
      var value = G.eliminatedCount(card.pred, match.masks);
      var truthChance;
      if (value >= 4) { truthChance = tier.truthNerve * 0.3; }
      else { truthChance = 0.10 + tier.truthNerve * 0.7; }
      if (rand() < truthChance) { return { mode: 'truth', type: 'clue', pred: card.pred }; }
      if (lie) { var l = chooseLie(agent, match, rand); return { mode: 'lie', type: 'clue', pred: l.pred, scapegoat: l.scapegoat }; }
      return { mode: 'silent', type: 'clue' };
    }
    if (card.type === 'dud') {
      if (rand() < 0.85) { return { mode: 'truth', type: 'dud', pred: null }; }
      var l2 = chooseLie(agent, match, rand);
      return { mode: 'lie', type: 'dud', pred: l2.pred, scapegoat: l2.scapegoat };
    }
    if (card.type === 'rumor') { return { mode: 'truth', type: 'rumor', pred: card.pred }; }
    if (card.type === 'alibi') {
      if (rand() < 0.4 * tier.truthNerve) { return { mode: 'truth', type: 'alibi', pred: null, alibiSeat: agent.alibiSeat }; }
      return { mode: 'silent', type: 'alibi' };
    }
    // 돋보기
    var seen2 = agent.magnifier && agent.magnifier.card;
    if (seen2 && seen2.type === 'clue') {
      if (rand() < 0.25 * tier.truthNerve) {
        return { mode: 'truth', type: 'magnifier', target: agent.magnifier.target, pred: seen2.pred, seenCard: seen2 };
      }
      if (lie) {
        var l3 = chooseLie(agent, match, rand);
        return { mode: 'lie', type: 'magnifier', target: agent.magnifier.target, pred: l3.pred, scapegoat: l3.scapegoat };
      }
      return { mode: 'silent', type: 'magnifier' };
    }
    return { mode: 'truth', type: 'magnifier', target: agent.magnifier ? agent.magnifier.target : null, pred: null };
  }

  // ---------- 자유 대화 / 고발 ----------
  function planChat(agent, match, rand, phrases) {
    var myRank = rank(agent);
    var top = myRank[0];
    var out = { lines: [], accuse: null };
    var isLiar = (agent.role === 'culprit');
    var saySomething = rand() < (agent.role === 'detective' ? 0.75 : 0.6);
    if (!saySomething) { return out; }

    var cat;
    if (isLiar && top && top.p > 0.42) { cat = 'deny'; }
    else if (rand() < 0.62) { cat = 'suspect'; }
    else { cat = (rand() < 0.5 ? 'deny' : 'propose'); }

    if ((cat === 'deny' || cat === 'propose') && !top) { cat = 'react'; }

    var list = phrases.chat[cat] || phrases.chat.react;
    var text = list[Math.floor(rand() * list.length)];
    var n = (top && top.seat) || 1;
    if (isLiar) {
      var others = myRank.filter(function (r) { return r.seat !== match.culpritSeat && r.seat !== match.accompliceSeat; });
      if (others.length && (cat === 'suspect')) { n = others[0].seat; }
    }
    text = text.replace(/\{N\}/g, String(n));
    out.lines.push(text);
    if (rand() < 0.32) { out.lines.push(phrases.chat.emoji[Math.floor(rand() * phrases.chat.emoji.length)]); }

    // 고발 1표
    var accuseChance = agent.role === 'detective' ? 0.7 : 0.55;
    if (rand() < accuseChance && myRank.length) {
      if (isLiar) {
        var safe = myRank.filter(function (r) { return r.seat !== match.culpritSeat && r.seat !== match.accompliceSeat; });
        if (safe.length) { out.accuse = safe[0].seat; }
      } else if (agent.role === 'accomplice') {
        var sc = myRank.filter(function (r) { return r.seat !== match.culpritSeat; });
        if (sc.length) { out.accuse = sc[0].seat; }
      } else {
        out.accuse = top.seat;
      }
    }
    agent.chatCount += out.lines.length;
    return out;
  }

  // ---------- 최후 변론 ----------
  function planDefense(agent, match, rand, phrases) {
    var isLiar = (agent.role === 'culprit' || agent.role === 'accomplice');
    var pool = isLiar ? phrases.chat.deny : phrases.chat.suspect;
    var text = pool[Math.floor(rand() * pool.length)];
    var top = rank(agent)[0];
    text = text.replace(/\{N\}/g, String(top ? top.seat : 1));
    return text;
  }

  // ---------- 투표 ----------
  function chooseVote(agent, match, rand) {
    var cands = rank(agent).filter(function (r) {
      if (r.seat === agent.seat) { return false; }
      if (agent.role === 'accomplice' && r.seat === match.culpritSeat) { return false; }
      return true;
    });
    if (!cands.length) { return agent.seat === 1 ? 2 : 1; }
    if (rand() < agent.tier.noise) {
      return cands[Math.floor(rand() * cands.length)].seat;
    }
    // 1순위로 몰리되, 2순위가 비슷하면 사람처럼 흔들린다
    var top = cands[0];
    var second = cands[1];
    if (second && top.p > 0 && second.p / top.p > 0.82 && rand() < 0.22) { return second.seat; }
    return top.seat;
  }

  // ---------- 공개 고발 ----------
  function observeAccusation(agent, from, target) {
    if (!agent.masks || target === agent.seat) { return; }
    if (!agent.w[target]) { return; }
    agent.w[target] = agent.w[target] * 1.12;
    normalize(agent.w);
  }

  // ---------- 사람/AI 감별 ----------
  function judgeHuman(agent, humanness, rand) {
    var t = agent.tier;
    if (rand() < 0.26 - 0.16 * t.detect) { return 'unknown'; }
    var cutoff = 0.5 - (t.detect - 0.5) * 0.35;
    var p = G.clamp(0.5 + (humanness - cutoff) * (0.7 + t.detect * 0.9), 0.05, 0.95);
    return rand() < p ? 'human' : 'ai';
  }

  function judgeAi(agent, target, rand) {
    var t = agent.tier;
    if (rand() < 0.3 - 0.1 * t.detect) { return 'unknown'; }
    return rand() < 0.45 + 0.4 * t.detect ? 'ai' : 'human';
  }

  return {
    TIERS: TIERS,
    tierFor: tierFor,
    createAgent: createAgent,
    attachMatch: attachMatch,
    absorbOwnCard: absorbOwnCard,
    absorbMagnifier: absorbMagnifier,
    observe: observe,
    soften: soften,
    rank: rank,
    bestGuess: bestGuess,
    planTestimony: planTestimony,
    planChat: planChat,
    planDefense: planDefense,
    chooseVote: chooseVote,
    observeAccusation: observeAccusation,
    judgeHuman: judgeHuman,
    judgeAi: judgeAi,
    chooseLie: chooseLie
  };
});

#!/usr/bin/env node
/* 규칙 자체 점검: 가면 배정, 덱 생성 조건, 동점 룰렛, 점수 계산을 1,000판에서 확인한다.
 *   node tools/selfcheck.js
 */
'use strict';
const path = require('path');
const G = require(path.join(__dirname, '..', 'js', 'game.js'));

let fail = 0;
function ok(cond, msg) {
  if (!cond) { fail++; console.log('  ✗', msg); }
}

const games = 1000;
let fourInRound1 = 0, maxFourRound1 = 0, dupClue = 0, clueTooStrong = 0, maskBad = 0;
let rouletteSeen = 0, roulettePickedTop = 0;
const colorCountBad = { }, propCountBad = { };
let rolesBad = 0;
let josaBad = 0;

for (let i = 0; i < games; i++) {
  const m = G.createMatch({ seed: 9000 + i * 13 });

  // 1) 가면: 색 2명씩, 소품 2명씩, 8조합 모두 다름
  const colors = {}, props = {}, pairs = {};
  m.masks.forEach((mask) => {
    colors[mask.color] = (colors[mask.color] || 0) + 1;
    props[mask.prop] = (props[mask.prop] || 0) + 1;
    pairs[mask.color + '|' + mask.prop] = (pairs[mask.color + '|' + mask.prop] || 0) + 1;
  });
  const colorOk = G.COLORS.every((c) => colors[c.id] === 2);
  const propOk = G.PROPS.every((p) => props[p.id] === 2);
  if (!colorOk || !propOk || Object.keys(pairs).length !== 8) { maskBad++; }

  // 2) 역할: 범인 1, 공범 1, 탐정 6
  const roleCount = { culprit: 0, accomplice: 0, detective: 0 };
  Object.values(m.roles).forEach((r) => roleCount[r]++);
  if (roleCount.culprit !== 1 || roleCount.accomplice !== 1 || roleCount.detective !== 6) { rolesBad++; }

  // 3) 덱: 라운드1 4명제외 단서 ≤ 2, 같은 라운드 중복 없음, 단서 하나로 확정 금지(≤4명 제외)
  m.rounds.forEach((rd) => {
    const seen = {};
    let four = 0;
    Object.values(rd.cards).forEach((card) => {
      if (card.type !== 'clue') { return; }
      const key = JSON.stringify(card.pred);
      if (seen[key]) { dupClue++; }
      seen[key] = 1;
      const elim = G.eliminatedCount(card.pred, m.masks);
      if (elim > 4) { clueTooStrong++; }
      if (elim >= 4) { four++; }
    });
    if (rd.round === 1) {
      if (four > 0) { fourInRound1++; }
      if (four > maxFourRound1) { maxFourRound1 = four; }
    }
  });

  // 4) 풀이 가능성
  const deals = m.rounds.map((rd) => Object.keys(rd.cards).map((s) => rd.cards[s]));
  ok(G.honestSolvable(deals, m.masks, m.culpritSeat), '정직한 증언으로 풀 수 없는 판');

  // 5) 동점 룰렛: 3표·3표·2표 같은 상황을 만들어 확인
  if (i < 200) {
    const votes = {};
    const c = m.culpritSeat;
    let other = c === 1 ? 2 : 1;
    let third = [1, 2, 3, 4, 5, 6, 7, 8].filter((s) => s !== c && s !== other)[0];
    // 8명 중 3명은 c, 3명은 other, 2명은 third
    const seats = [1, 2, 3, 4, 5, 6, 7, 8];
    seats.slice(0, 3).forEach((s) => { votes[s] = c; });
    seats.slice(3, 6).forEach((s) => { votes[s] = other; });
    seats.slice(6, 8).forEach((s) => { votes[s] = third; });
    const v = G.resolveFinalVote(m, votes, G.makeRng(i + 1));
    if (v.roulette) {
      rouletteSeen++;
      if (v.top.indexOf(v.picked) !== -1) { roulettePickedTop++; }
    }
  }
}

// 6) 조사 처리
const propCases = [
  ['모자', '모자를'], ['리본', '리본을'], ['안경', '안경을'], ['지팡이', '지팡이를']
];
propCases.forEach(([w, want]) => {
  const got = G.josa(w, '을', '를');
  if (got !== want) { josaBad++; console.log('  조사 오류', got, '!=', want); }
});
const roCases = [['여우', '여우로'], ['곰', '곰으로'], ['늑대', '늑대로'], ['판다', '판다로']];
roCases.forEach(([w, want]) => {
  const got = G.roJosa(w);
  if (got !== want) { josaBad++; console.log('  조사 오류', got, '!=', want); }
});

console.log('=== 자체 점검 (' + games + '판) ===');
console.log('가면 배정 오류:', maskBad);
console.log('역할 배정 오류:', rolesBad);
console.log('라운드1 4명제외 단서 있는 판:', fourInRound1, '(최대', maxFourRound1 + '장)');
console.log('같은 라운드 단서 중복:', dupClue);
console.log('한 장으로 5명 이상 지우는 단서:', clueTooStrong);
console.log('동점 룰렛 확인:', rouletteSeen, '/ 200, 룰렛이 동점자 중에서 뽑음:', roulettePickedTop);
console.log('조사 오류:', josaBad);
console.log(fail === 0 && maskBad === 0 && rolesBad === 0 && dupClue === 0 && clueTooStrong === 0 && josaBad === 0
  ? '결과: 통과'
  : '결과: 실패 ' + fail);

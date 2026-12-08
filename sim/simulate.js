#!/usr/bin/env node
/* 범인은 누굴까? — AI끼리 자동 대전 시뮬레이터
 *
 *   node sim/simulate.js                      # 1000판, 보통 난이도
 *   node sim/simulate.js --games 5000 --difficulty sharp
 *   node sim/simulate.js --json out.json
 *
 * 실제 게임 엔진(js/game.js)과 AI(js/ai.js)를 그대로 써서 8좌석 전부 AI로 돌린다.
 */
'use strict';

const path = require('path');
const G = require(path.join(__dirname, '..', 'js', 'game.js'));
const AI = require(path.join(__dirname, '..', 'js', 'ai.js'));
const phrases = require(path.join(__dirname, '..', 'data', 'phrases.json'));

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return def;
  return process.argv[i + 1];
}

function pickMagnifierTarget(agent, match, rand) {
  const ranked = AI.rank(agent);
  if (rand() < 0.6 && ranked.length) return ranked[0].seat;
  const seats = [];
  for (let s = 1; s <= G.SEATS; s++) if (s !== agent.seat) seats.push(s);
  return seats[Math.floor(rand() * seats.length)];
}

function playGame(seed, difficulty) {
  const match = G.createMatch({ seed: seed, difficulty: difficulty });
  const rand = G.makeRng((seed ^ 0x7f4a7c15) >>> 0);
  const tier = AI.tierFor(difficulty);
  const agents = {};
  for (let s = 1; s <= G.SEATS; s++) {
    agents[s] = AI.createAgent(match, s, tier, rand);
    AI.attachMatch(agents[s], match);
  }

  for (let r = 1; r <= 3; r++) {
    const round = match.rounds[r - 1];

    // 1) 증거 뽑기
    for (let s = 1; s <= G.SEATS; s++) {
      const card = G.cardOf(match, r, s);
      if (card.type === 'magnifier') {
        const target = pickMagnifierTarget(agents[s], match, rand);
        AI.absorbMagnifier(agents[s], match, target, G.cardOf(match, r, target));
      }
      AI.absorbOwnCard(agents[s], match, card, r, rand);
    }

    // 2) 증언 (번호 순서)
    for (let s = 1; s <= G.SEATS; s++) {
      const stmt = AI.planTestimony(agents[s], match, rand);
      stmt.seat = s;
      stmt.round = r;
      round.testimonies.push(stmt);
      for (let t = 1; t <= G.SEATS; t++) {
        if (t !== s) AI.observe(agents[t], s, stmt);
      }
    }

    // 3) 자유 대화 + 고발
    for (let s = 1; s <= G.SEATS; s++) {
      const plan = AI.planChat(agents[s], match, rand, phrases);
      if (plan.accuse) {
        round.accusations.push({ from: s, target: plan.accuse });
        match.accusations.push({ round: r, from: s, target: plan.accuse });
        for (let t = 1; t <= G.SEATS; t++) if (t !== s) AI.observeAccusation(agents[t], s, plan.accuse);
      }
    }

    // 라운드가 끝나면 사람처럼 조금씩 흐려진다
    for (let s = 1; s <= G.SEATS; s++) AI.soften(agents[s]);
  }

  // 최후 변론 대상(가장 많이 고발된 1명)
  const accusationCount = {};
  match.accusations.forEach((a) => { accusationCount[a.target] = (accusationCount[a.target] || 0) + 1; });
  let defenseSeat = null, best = -1;
  Object.keys(accusationCount).forEach((s) => {
    if (accusationCount[s] > best) { best = accusationCount[s]; defenseSeat = Number(s); }
  });

  // 4) 최종 투표
  const votes = {};
  for (let s = 1; s <= G.SEATS; s++) votes[s] = AI.chooseVote(agents[s], match, rand);

  const scored = G.scoreMatch(match, votes, null, rand);
  return {
    seed, difficulty, match, votes, scored, defenseSeat,
    culpritSeat: match.culpritSeat,
    detectiveWin: scored.verdict.detectiveWin,
    roulette: scored.verdict.roulette,
    culpritVotes: scored.verdict.counts[match.culpritSeat] || 0,
    solvable: match.solvable,
    deckAttempts: match.deckAttempts
  };
}

function run(games, difficulty) {
  const t0 = Date.now();
  let wins = 0, roulette = 0, culpritVotesSum = 0, unsolvable = 0;
  const voteHist = {};
  const attemptsHist = {};
  const per = { easy: 0, normal: 0, sharp: 0 };
  const humanSeatCulprit = { n: 0, w: 0 };

  for (let i = 0; i < games; i++) {
    const res = playGame(0x1000 + i * 7919, difficulty);
    if (res.detectiveWin) wins++;
    if (res.roulette) roulette++;
    culpritVotesSum += res.culpritVotes;
    if (!res.solvable) unsolvable++;
    voteHist[res.culpritVotes] = (voteHist[res.culpritVotes] || 0) + 1;
    attemptsHist[res.deckAttempts] = (attemptsHist[res.deckAttempts] || 0) + 1;
    per[difficulty]++;
  }

  const winRate = (games - wins) / games;
  return {
    games, difficulty,
    culpritWinRate: winRate,
    detectiveWinRate: wins / games,
    rouletteRate: roulette / games,
    avgVotesOnCulprit: culpritVotesSum / games,
    unsolvableDecks: unsolvable,
    voteHist, attemptsHist,
    ms: Date.now() - t0
  };
}

const games = Number(arg('games', 1000));
const difficulty = arg('difficulty', 'normal');
const jsonOut = arg('json', null);
const result = run(games, difficulty);

console.log('=== 범인은 누굴까? AI 자동 대전 ===');
console.log(`난이도: ${difficulty} / ${result.games}판 / ${result.ms}ms`);
console.log(`범인 승률: ${(result.culpritWinRate * 100).toFixed(1)}%  (목표 40~50%)`);
console.log(`탐정 승률: ${(result.detectiveWinRate * 100).toFixed(1)}%`);
console.log(`동점 룰렛 발생: ${(result.rouletteRate * 100).toFixed(1)}%`);
console.log(`범인이 받은 평균 득표: ${result.avgVotesOnCulprit.toFixed(2)}표`);
console.log(`정직 증언으로 풀 수 없는 판: ${result.unsolvableDecks}판`);
console.log('범인 득표 분포:', JSON.stringify(result.voteHist));
console.log('덱 재생성 횟수 분포:', JSON.stringify(result.attemptsHist));

if (jsonOut) {
  require('fs').writeFileSync(jsonOut, JSON.stringify(result, null, 2));
}

module.exports = { playGame, run };

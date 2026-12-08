/* js/net.js — 온라인(M4) 자리를 미리 잡아 둔 어댑터
 *
 * 지금 배포본은 '혼자 하기'만 지원한다. 방 만들기/입장은 Firebase Realtime Database를
 * 붙이는 M4에서 이 파일의 Session 인터페이스만 구현하면 된다.
 *
 *   Net.available      온라인 사용 가능 여부
 *   Net.createSession  Session 객체 반환
 *   Session.createRoom(difficulty) -> roomCode
 *   Session.joinRoom(code, nickname) -> room
 *   Session.push(path, value) / Session.subscribe(path, cb) / Session.leave()
 *
 * Firebase를 붙일 때의 데이터 구조(기획서 9페이지):
 *   rooms/{code}/meta, seats/{1..8}, phase, bubbles, testimony/{round}/{seat},
 *   votes/{seat}, tags/{seat}, private/{uid}, reveal
 */
(function (root) {
  'use strict';

  function LocalSession() {
    this.mode = 'local';
    this.roomCode = null;
  }
  LocalSession.prototype.createRoom = function () {
    throw new Error('온라인 방은 다음 업데이트(M4)에서 열립니다.');
  };
  LocalSession.prototype.joinRoom = function () {
    throw new Error('온라인 방은 다음 업데이트(M4)에서 열립니다.');
  };
  LocalSession.prototype.push = function () {};
  LocalSession.prototype.subscribe = function () { return function () {}; };
  LocalSession.prototype.leave = function () {};

  root.Net = {
    available: false,
    mode: 'local',
    createSession: function () { return new LocalSession(); },
    // 방 코드 생성 규칙(4자리) — M4에서 그대로 쓴다
    makeRoomCode: function (rand) {
      var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      var out = '';
      for (var i = 0; i < 4; i++) { out += chars[Math.floor((rand ? rand() : Math.random()) * chars.length)]; }
      return out;
    }
  };
})(typeof self !== 'undefined' ? self : this);

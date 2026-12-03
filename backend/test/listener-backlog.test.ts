/**
 * A listener whose phone stops reading its socket (an iPhone switched to
 * another app freezes the page) must not have the whole sermon's audio queued
 * for it, or it comes back to minutes of old audio played before anything
 * live. Listeners that keep up must get exactly what they got before.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { Session } from '../src/session';

class FakeSocket {
  readyState: number = WebSocket.OPEN;
  bufferedAmount = 0;
  sent: Record<string, unknown>[] = [];
  raw: string[] = [];
  send(msg: string): void {
    this.raw.push(msg);
    this.sent.push(JSON.parse(msg));
  }
}

const LIMIT = Session.LISTENER_AUDIO_BACKLOG_BYTES;

function sentence(session: Session, seq: number, chunks = 3): void {
  session.broadcast({ type: 'translation', seq, sermon: `line ${seq}`, direct: `line ${seq}`, timestamp: seq });
  session.broadcast({ type: 'audio_start', seq });
  for (let i = 0; i < chunks; i++) session.broadcast({ type: 'audio_chunk', seq, data: `c${seq}-${i}` });
  session.broadcast({ type: 'audio_end', seq });
}

function newSession(...sockets: FakeSocket[]): Session {
  const session = new Session('test-room');
  for (const s of sockets) session.addListener(s as unknown as WebSocket);
  return session;
}

test('a listener that keeps up gets every message, byte for byte as before', () => {
  const ws = new FakeSocket();
  const session = newSession(ws);
  sentence(session, 1);
  sentence(session, 2);
  const expected = [1, 2].flatMap((seq) => [
    JSON.stringify({ type: 'translation', seq, sermon: `line ${seq}`, direct: `line ${seq}`, timestamp: seq }),
    JSON.stringify({ type: 'audio_start', seq }),
    ...[0, 1, 2].map((i) => JSON.stringify({ type: 'audio_chunk', seq, data: `c${seq}-${i}` })),
    JSON.stringify({ type: 'audio_end', seq }),
  ]);
  assert.deepEqual(ws.raw, expected);
});

test('a backed-up listener skips whole sentences of audio but keeps every caption', () => {
  const ws = new FakeSocket();
  const session = newSession(ws);
  ws.bufferedAmount = LIMIT + 1;
  sentence(session, 1);
  sentence(session, 2);
  assert.deepEqual(ws.sent.map((m) => m.type), ['translation', 'translation']);

  // It drains: the next sentence arrives whole.
  ws.bufferedAmount = 0;
  sentence(session, 3);
  assert.deepEqual(
    ws.sent.filter((m) => m.seq === 3).map((m) => m.type),
    ['translation', 'audio_start', 'audio_chunk', 'audio_chunk', 'audio_chunk', 'audio_end'],
  );
});

test('a sentence already started is never cut mid-word', () => {
  const ws = new FakeSocket();
  const session = newSession(ws);
  session.broadcast({ type: 'audio_start', seq: 1 });
  session.broadcast({ type: 'audio_chunk', seq: 1, data: 'a' });
  ws.bufferedAmount = LIMIT + 1; // falls behind mid-sentence
  session.broadcast({ type: 'audio_chunk', seq: 1, data: 'b' });
  session.broadcast({ type: 'audio_end', seq: 1 });
  assert.deepEqual(ws.sent.map((m) => m.type), ['audio_start', 'audio_chunk', 'audio_chunk', 'audio_end']);
  // ...and the decision applies from the next sentence.
  session.broadcast({ type: 'audio_start', seq: 2 });
  session.broadcast({ type: 'audio_chunk', seq: 2, data: 'c' });
  assert.equal(ws.sent.length, 4);
});

test('one frozen phone does not affect anyone else in the room', () => {
  const frozen = new FakeSocket();
  const fine = new FakeSocket();
  const session = newSession(frozen, fine);
  frozen.bufferedAmount = LIMIT * 4;
  sentence(session, 1);
  assert.equal(frozen.sent.length, 1);
  assert.equal(fine.sent.length, 6);
});

test('a listener that leaves is forgotten', () => {
  const ws = new FakeSocket();
  const session = newSession(ws);
  ws.bufferedAmount = LIMIT + 1;
  session.broadcast({ type: 'audio_start', seq: 1 });
  session.removeListener(ws as unknown as WebSocket);
  assert.equal((session as unknown as { skippingAudio: Map<unknown, unknown> }).skippingAudio.size, 0);
});

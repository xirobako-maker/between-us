import test from 'node:test';
import assert from 'node:assert/strict';
import { worldEchoNote } from '../world-echo.mjs';

const at = '2026-12-29T10:00:00.000Z';
const around = (who, text) => ({ at, kind: 'around', who, text });

test('the world sees what it has been repeating: one person\'s openings, a message habit, a run of narration', () => {
  const note = worldEchoNote([
    around('佐伯', '佐伯がメニューを置いて「……こちら、どうぞ」と言った。'),
    around('佐伯', '「……あの、昨日の件ですけど」'),
    around('佐伯', '「……いえ、なんでもないです」'),
    around('佐伯', '「お水、置いておきます」'),
    ...['……そうですか。', '……どうぞ。', '……ええ。'].map(text => ({ at, kind: 'said', to: '佐伯', text })),
    ...['まあ、急ぎではないので。', 'まあ了解です。', 'まあ、またあとで。', '明日でも大丈夫です。'].map(text => ({ at, kind: 'to_him', from: '岡本', text })),
    around('', '店の奥で皿の音が止まった。'),
    around('', '店の奥で皿の音が続く。'),
    around('', '店の奥で皿の音がした。'),
  ]);
  assert.match(note, /^【最近のあなたの書き方】（上の記録から数えたもの。資料であって、禁止ではない）/);
  assert.match(note, /佐伯（4行）：「……」で始まる×3/, 'his own words are not counted as anyone\'s');
  assert.match(note, /岡本（4行）：「まあ」で始まる×3/);
  assert.match(note, /地の文：「店の奥で皿の音が」×3/);
  assert.match(note, /今回の一行一行は、その人がいま言うとおりに。$/);
});

test('nothing repeated, or too few lines to tell: nothing to say', () => {
  assert.equal(worldEchoNote([]), '');
  assert.equal(worldEchoNote([around('佐伯', '「……どうも」'), around('佐伯', '「……はい」'), around('佐伯', '「……では」')]), '', 'three lines are too few');
  assert.equal(worldEchoNote(['今日は寒い。', '雨が降った。', '電話が鳴った。'].map(text => around('', text))), '');
  assert.equal(worldEchoNote([...Array(4)].map(() => ({ at, kind: 'her', text: '「……ねえ」' }))), '', 'her lines are hers');
});

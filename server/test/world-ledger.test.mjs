import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerInTurn, lastSeenIn, FADE_DAYS, FADE_MS } from '../world-ledger.mjs';

const tz = 'Asia/Tokyo';
const now = new Date('2027-02-10T03:00:00Z'); // 12:00 in Tokyo
const daysAgo = d => new Date(now.getTime() - d * 86_400_000).toISOString();
const entry = (who, topic, at) => ({ at, who, topic, fact: '…' });

test('old people fade after about 24 days, as a memory does in Ombre', () => {
  assert.equal(FADE_DAYS, 24);
});

test('someone the world made up fades when not seen or settled for weeks; seen lately, mentioned, or him, they stay', () => {
  const ledger = [
    entry('田中', '人物', daysAgo(30)),
    entry('鈴木', '人物', daysAgo(30)),
    entry('高橋さん', '人物', daysAgo(30)),
    entry('伊藤', '人物', daysAgo(10)),
    entry('松山', '近況', daysAgo(90)),
    entry('山田太郎', '人物', daysAgo(40)),
  ];
  const lastSeen = who => (who === '鈴木' ? Date.parse(daysAgo(3)) : null);
  const kept = ledgerInTurn(ledger, { now, tz, about: '高橋が来た。山田の話。', lastSeen }).map(x => x.who);
  assert.deepEqual(kept, ['鈴木', '高橋さん', '伊藤', '松山', '山田太郎'], 'the honorific and the given name are not needed to recognise them');
  assert.deepEqual(ledgerInTurn(ledger, { now, tz }).map(x => x.who), ['伊藤', '松山']);
});

test('a person fades as a whole: one fact settled lately keeps the older ones too', () => {
  const ledger = [entry('田中', '人物', daysAgo(40)), entry('田中', '近況', daysAgo(5))];
  assert.equal(ledgerInTurn(ledger, { now, tz }).length, 2);
});

test('what holds for one day stops after that day, even for him', () => {
  const ledger = [
    entry('田中', '今日の予定', '2027-02-09T05:00:00Z'),
    entry('田中', '今日の夕方', '2027-02-10T01:00:00Z'),
    entry('田中', '明日の約束', '2027-02-09T05:00:00Z'),
    entry('田中', '明日の朝', '2027-02-08T05:00:00Z'),
    entry('松山', '今夜', '2027-02-09T05:00:00Z'),
  ];
  assert.deepEqual(ledgerInTurn(ledger, { now, tz }).map(x => x.topic), ['今日の夕方', '明日の約束']);
});

test('last seen: the newest line naming them as who, from or to, or a mail with her that has gone; nothing before since', () => {
  const entries = [
    { at: daysAgo(20), kind: 'around', who: '佐藤 一郎', text: '…' },
    { at: daysAgo(10), kind: 'to_him', from: '中村', text: '…' },
    { at: daysAgo(2), kind: 'said', to: '中村', text: '…' },
    { at: daysAgo(40), kind: 'around', who: '田中、鈴木', text: '…' },
    { at: daysAgo(5), kind: 'around', who: '小林と吉田', text: '…' },
  ];
  const mails = [
    { from: '高橋', to: 'her', date: daysAgo(6), sentAt: daysAgo(6) },
    { from: 'her', to: '伊藤', date: daysAgo(1), sentAt: daysAgo(1) },
    { from: '山田', to: 'her', date: daysAgo(-1), sentAt: null },
  ];
  const seen = lastSeenIn({ entries, mails }, now.getTime() - FADE_MS);
  assert.equal(seen('佐藤'), Date.parse(daysAgo(20)));
  assert.equal(seen('中村'), Date.parse(daysAgo(2)));
  assert.equal(seen('吉田'), Date.parse(daysAgo(5)));
  assert.equal(seen('高橋'), Date.parse(daysAgo(6)));
  assert.equal(seen('伊藤'), Date.parse(daysAgo(1)));
  assert.equal(seen('山田'), null, 'a mail not sent yet');
  assert.equal(seen('田中'), null, 'too long ago to look for');
});

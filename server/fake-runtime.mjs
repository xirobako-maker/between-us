// A stand-in for agy: answers in the right shape without any model, for tests and for trying the page.
// Its lines are placeholders, not his voice.
export function createFakeRuntime({ script, delayMs = 0 } = {}) {
  const calls = [];
  let n = 0;
  return {
    name: 'fake',
    calls,
    async run(request) {
      calls.push(request);
      n += 1;
      if (delayMs) await new Promise(r => setTimeout(r, delayMs));
      if (script) return script(request, n);
      const isWorld = request.workspace.endsWith('world');
      const conversationId = request.conversationId || `fake-${isWorld ? 'world' : 'him'}-${n}`;
      if (isWorld) return { conversationId, structured: { happening: '' } };
      // 「相见」: an invitation is taken up at once; in a meeting he says a line and does something.
      const meeting = request.prompt.includes('【相見】') || request.prompt.includes('【相見の誘い】');
      if (meeting) {
        return {
          conversationId,
          structured: {
            inner_voice: `（テストの心の声 ${n}）`,
            messages: [],
            status: { side: 'here', place: 'テストの場所', doing: `彼女と会っている ${n}`, until: '23:59', phone: 'away' },
            ...(request.prompt.includes('【相見の誘い】') ? { invitation_reply: { accept: true, words: '（テスト：いいよ）' } } : {}),
            meeting: { lines: [{ kind: 'do', text: `（テストの動作 ${n}）` }, { kind: 'say', text: `（テストの台詞 ${n}）` }], end: false },
          },
        };
      }
      const hasMessage = request.prompt.includes('【彼女から】\n');
      if (hasMessage) {
        return { conversationId, structured: { inner_voice: `（テストの心の声 ${n}）`, messages: [`（テスト応答 ${n}）`], ...(n % 2 ? {} : { voice_note: `（テストのボイス ${n}）`.padEnd(14 * (n % 4 ? 1 : 5), '…') }), status: { side: 'here', place: 'テストの場所', doing: `テスト ${n}`, until: '23:59' } } };
      }
      return {
        conversationId,
        structured: {
          inner_voice: `（テストの心の声 ${n}）`,
          messages: [],
          status: { side: 'there', place: 'テストの向こう側', doing: `テスト ${n}`, until: '23:59' },
          word_photo: { place: 'テストの向こう側', text: `（テスト用の文字写真 ${n}）` },
        },
      };
    },
  };
}

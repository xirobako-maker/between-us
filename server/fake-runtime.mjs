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
      const hasMessage = request.prompt.includes('【彼女から】\n');
      if (hasMessage) {
        return { conversationId, structured: { messages: [`（テスト応答 ${n}）`], status: { side: 'here', place: 'テストの場所', doing: `テスト ${n}`, until: '23:59' } } };
      }
      return {
        conversationId,
        structured: {
          messages: [],
          status: { side: 'there', place: 'テストの向こう側', doing: `テスト ${n}`, until: '23:59' },
          word_photo: { place: 'テストの向こう側', text: `（テスト用の文字写真 ${n}）` },
        },
      };
    },
  };
}

import assert from 'node:assert/strict'
import { Config, handleQuery } from '../lib/index.mjs'
import { TRANSLATION_EVENT, TRANSLATION_MARK } from '../lib/agy-translation.mjs'
import { createSessionFollower } from '../lib/session-follower.mjs'

const reply = (seq, id, text) => ({ type: 'assistant/message', seq, time: seq, data: { turn: 1, step: 0,
  message: { id, role: 'assistant', content: [{ type: 'reasoning', text: 'thinking' }, { type: 'text', text }] } } })
const translation = (seq, messageId, text) => ({ type: TRANSLATION_EVENT, seq, time: seq, data: { messageId, text } })
const historyApi = events => ({ sessions: { history: async () => ({ historyFormatVersion: 4, cursor: events.at(-1).seq,
  hasMore: false, events: events.map(event => ({ event })) }) } })
const page = (events, translations, view = 'conversation') =>
  handleQuery(historyApi(events), null, null, { type: 'history', sessionId: 's1', view }, translations ? { translations } : undefined)

assert.equal(Config({}).agyTranslationEnabled, false)

// Off (default): history is byte-for-byte the upstream projection, translation events included.
{
  const events = [reply(1, 'm1', 'Hello'), translation(2, 'm1', '你好')]
  const off = await page(events)
  assert.deepEqual(off.events.map(event => event.type), ['assistant/message', TRANSLATION_EVENT])
  assert.deepEqual(off.events[0].data.message.content, events[0].data.message.content)
}

// On: the translation replaces the reply text, the original moves into the
// collapsed reasoning, and the conversation view drops the folded event.
{
  const translations = new Map()
  const on = await page([reply(1, 'm1', 'Hello'), translation(2, 'm1', '你好')], translations)
  assert.deepEqual(on.events.map(event => event.type), ['assistant/message'])
  assert.deepEqual(on.events[0].data.message.content, [
    { type: 'reasoning', text: '查看原文\n\nHello\n\n---\n\n原有思考过程\n\n' },
    { type: 'reasoning', text: 'thinking' },
    { type: 'text', text: '你好' + TRANSLATION_MARK },
  ])
  // The raw view keeps the event so other consumers still see it.
  const raw = await page([reply(1, 'm1', 'Hello'), translation(2, 'm1', '你好')], translations, 'raw')
  assert.deepEqual(raw.events.map(event => event.type), ['assistant/message', TRANSLATION_EVENT])

  // An older page must not undo a later retranslation that is already known.
  await page([reply(1, 'm1', 'Hello'), translation(5, 'm1', '您好')], translations)
  const older = await page([reply(1, 'm1', 'Hello'), translation(2, 'm1', '你好')], translations)
  assert.equal(older.events[0].data.message.content.at(-1).text, '您好' + TRANSLATION_MARK)

  // On, but no translation source: nothing changes.
  const plain = await page([reply(7, 'm2', 'Plain')], translations)
  assert.deepEqual(plain.events[0].data.message.content, reply(7, 'm2', 'Plain').data.message.content)
}

// refresh() reopens the live follow at once: a fresh snapshot, no error frame, no back-off.
{
  let opens = 0
  const frames = []
  const errors = []
  const follower = createSessionFollower({ async openSessionStream(sessionId, signal) {
    opens++
    return (async function* () {
      yield { type: 'snapshot', header: { version: 4, id: sessionId }, cursor: opens, records: [], hasMore: false,
        projections: { asOfSeq: opens, values: {} }, assistantStream: { revision: 0 } }
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      throw Object.assign(new Error('aborted'), { code: 'aborted' })
    })()
  } }, { retryMs: 60_000,
    onFrame(frame) {
      frames.push(frame)
      if (opens === 1) queueMicrotask(() => assert.equal(follower.refresh(), true))
      else follower.stop()
    },
    onError(error) { errors.push(error) },
  })
  assert.equal(follower.refresh(), false, 'nothing to refresh before start')
  const started = Date.now()
  await follower.start('s1', 'sub')
  assert.equal(opens, 2)
  assert.deepEqual(frames.map(frame => frame.type), ['snapshot', 'snapshot'])
  assert.deepEqual(errors, [])
  assert.ok(Date.now() - started < 10_000, 'refresh must not wait for the retry back-off')
}

console.log('AGY TRANSLATION TESTS PASSED')

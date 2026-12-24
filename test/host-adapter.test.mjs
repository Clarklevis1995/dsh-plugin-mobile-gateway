import { createTestPeer } from './helpers/peer.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createDshHostAdapter, readHistoryRecords } from '../lib/dsh-host-adapter.mjs'

const gatewaySource = fs.readFileSync(new URL('../lib/index.mjs', import.meta.url), 'utf8')
assert.doesNotMatch(gatewaySource, /apiProxy|api\.events\.mux|api\.respond\s*\(/)
assert.doesNotMatch(gatewaySource, /typertGateway\.invoke|typertGateway\.stream/)

const packed = {
  type: 'event',
  event: {
    type: 'assistant/message', seq: 5, time: 107,
    data: { turn: 2, step: 1, message: { content: [{ type: 'text', text: '你好' }] },
      stream: [{ type: 'text-chunks', time0: 100, index: 0, texts: ['你', '好'], dt: [7] }] },
  },
}
assert.deepEqual(readHistoryRecords([packed]), [packed.event])
assert.throws(() => readHistoryRecords([{ type: 'chunks', event: packed.event }]), /requires event records/)

const peer = createTestPeer()
const calls = []
const turnOutline = [{ turn: 1, seq: 1, prompt: '调整输入框阴影', response: '已减轻阴影。' }]
const gateway = {
  async invoke(call) {
    assert.equal(call.peer, peer)
    assert.equal(call.peer.signal.aborted, false)
    calls.push(call)
    if (call.namespace === 'session' && call.method === 'events') {
      return { records: [{ type: 'event', event: { type: 'user/message', seq: 1, time: 1, data: {} } }], hasMore: false }
    }
    if (call.namespace === 'session' && call.method === 'modelCatalog') {
      return {
        default: { provider: 'deepseek', model: 'chat' },
        routableProviders: ['deepseek'],
        groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'chat', name: 'Chat' }] }],
        failures: [],
      }
    }
    if (call.namespace === 'session' && call.method === 'list') return { items: [{ sessionId: 's1' }] }
    if (call.namespace === 'session' && call.method === 'canOpenWorkspacePath') return true
    if (call.namespace === 'permissionPresets' && call.method === 'catalog') return {
      options: [{ value: 'ask', name: 'Ask' }], defaultOptions: [{ value: 'ask', name: 'Ask' }], defaultPreset: 'ask',
    }
    if (call.namespace === 'llm' && call.method === 'listConfigurableProviders') return [{ provider: 'deepseek', displayName: 'DeepSeek', settingsNs: 'deepseek', settingsPath: [] }]
    if (call.namespace === 'goals' && call.method === 'edit') return { id: 'goal-1', revision: 2 }
    if (call.namespace === 'goals' && call.method === 'clear') return { id: 'goal-1', revision: 3 }
    if (call.namespace === 'commands' && call.method === 'list') return []
    if (call.namespace === 'schedule' && call.method === 'catalog') return []
    if (call.namespace === 'schedule' && call.method === 'list') return { items: [], shown: 0, total: 0, limit: 100, offset: 0 }
    if (call.namespace === 'schedule') return { id: 'task-1', deleted: true }
    return { accepted: true }
  },
  async stream(call) {
    assert.equal(call.peer, peer)
    assert.equal(call.peer.signal.aborted, false)
    calls.push(call)
    if (call.namespace === 'speech' || call.method === 'control') return (async function* () {})()
    if (call.namespace === 'workspace') {
      return (async function* () {
        yield { type: 'baseline', value: { items: [{ workspaceId: 'w1' }], archivedSessionIds: [] } }
      })()
    }
    if (call.namespace === 'session' && call.method === 'follow') {
      return (async function* () {
        yield {
          type: 'snapshot',
          header: { version: 4, id: 's1' },
          cursor: 9,
          records: [packed],
          hasMore: true,
          projections: { asOfSeq: 9, values: { turnOutline,
            modelSelection: { lastUsed: null, next: { provider: 'deepseek', model: 'chat' } } } },
        }
      })()
    }
    throw new Error(`unexpected stream ${call.namespace}/${call.method}`)
  },
}

const host = createDshHostAdapter(gateway, peer)
assert.equal(host.dshVersion, undefined)
assert.equal((await host.describeHost()).dshVersion, undefined)
calls.length = 0
assert.throws(() => createDshHostAdapter(gateway), /requires a DSH Connection Peer/)

// 官方流式路由走 Connection 注册表与固定 Peer，不发送真实 HTTP 请求。
{
  let available = true
  let rejection
  const uploadHost = createDshHostAdapter(gateway, peer, {
    createSharedFetchHandler(channel) {
      assert.equal(channel, '/api')
      return {
        requestBodyMode: ({ method, url }) => {
          assert.equal(method, 'POST')
          assert.equal(url.pathname, '/api/session/uploadFileBinary')
          return available ? 'streaming' : 'buffered'
        },
        async fetch(request, receiver) {
          assert.equal(receiver, peer)
          const url = new URL(request.url)
          assert.equal(url.searchParams.get('sessionId'), 's1')
          assert.equal(url.searchParams.get('name'), '报告 #1.pdf')
          assert.equal(request.headers.get('content-type'), 'application/octet-stream')
          assert.deepEqual(Buffer.from(await request.arrayBuffer()), Buffer.from([0, 255, 13]))
          return Response.json(rejection ? { ok: false, error: rejection }
            : { ok: true, value: { receiptId: 'receipt-1', file: { attachmentId: 'opaque', name: '报告 #1.pdf', bytes: 3 } } })
        },
      }
    },
  })
  const request = () => ({ sessionId: 's1', name: '报告 #1.pdf', data: (async function* () { yield Buffer.from([0, 255]); yield Buffer.from([13]) })() })
  assert.equal(uploadHost.files.available(), true)
  assert.equal((await uploadHost.files.upload(request())).receiptId, 'receipt-1')
  rejection = { code: 'session/attachment-invalid', message: 'unsupported provider' }
  await assert.rejects(() => uploadHost.files.upload(request()), { code: 'session/attachment-invalid' })
  const cancelled = new AbortController()
  cancelled.abort(Object.assign(new Error('cancelled'), { code: 'file-upload-cancelled' }))
  await assert.rejects(() => uploadHost.files.upload(request(), cancelled.signal), { code: 'file-upload-cancelled' })
  available = false
  assert.equal(uploadHost.files.available(), false)
  await assert.rejects(() => uploadHost.files.upload(request()), { code: 'file-upload-unavailable' })
  assert.equal(host.files.available(), false)
}

// 官方实验性语音 Remote 使用各自的真实参数名，并传递取消信号。
{
  const signal = new AbortController().signal
  const request = { audioBase64: 'AA==', providerId: 'sensevoice-local', language: 'zh' }
  await host.speech.catalog(signal)
  await host.speech.transcribe(request, signal)
  await host.speech.prepare('sensevoice-local', { downloadSource: 'https://hf-mirror.com' }, signal)
  await host.speech.configure({ language: 'zh' }, signal)
  await host.speech.cancelPreparation('sensevoice-local', signal)
  assert.deepEqual(calls.filter(call => call.namespace === 'speech'), [
    { peer, namespace: 'speech', method: 'catalog', args: {}, signal },
    { peer, namespace: 'speech', method: 'transcribe', args: { request }, signal },
    { peer, namespace: 'speech', method: 'prepare', args: { providerId: 'sensevoice-local', options: { downloadSource: 'https://hf-mirror.com' } }, signal },
    { peer, namespace: 'speech', method: 'configure', args: { patch: { language: 'zh' } }, signal },
    { peer, namespace: 'speech', method: 'cancelPreparation', args: { providerId: 'sensevoice-local' }, signal },
  ])
}

await host.sessions.list()
const sessionListCall = calls.find((call) => call.namespace === 'session' && call.method === 'list')
assert.deepEqual(sessionListCall.args, { _request: {} })

const history = await host.sessions.history({ sessionId: 's1' })
assert.equal(history.events.length, 1)
assert.equal(history.events[0].event.seq, 5)
assert.equal(history.historyFormatVersion, 4)
assert.equal(history.cursor, 9)
assert.equal(history.projections.asOfSeq, 9)
assert.deepEqual(history.projections.values.turnOutline, turnOutline)

const older = await host.sessions.history({ sessionId: 's1', beforeSeq: 5, maxMessages: 20 })
assert.equal(older.events[0].event.type, 'user/message')
assert.deepEqual(older.projections.values.turnOutline, turnOutline)
assert.equal(calls.filter(call => call.namespace === 'session' && call.method === 'follow').at(-1).args.request.maxMessages, 1)
const pageCall = calls.find((call) => call.namespace === 'session' && call.method === 'events')
assert.deepEqual(pageCall.args, {
  request: {
    address: { kind: 'session', sessionId: 's1' },
    throughSeq: 9,
    beforeSeq: 5,
    maxMessages: 20,
  },
})

await host.sessions.prompt({ sessionId: 's1', mode: 'queue', content: [{ type: 'text', text: 'hi' }] })
const promptCall = calls.find((call) => call.namespace === 'session' && call.method === 'prompt')
assert.equal(typeof promptCall.args.request.requestId, 'string')
assert.equal(promptCall.args.request.sessionId, 's1')

assert.deepEqual(await host.sessions.cancel({ sessionId: 's1' }), { accepted: true })
const cancelCall = calls.find((call) => call.namespace === 'session' && call.method === 'cancel')
assert.deepEqual(cancelCall.args, { request: { sessionId: 's1' } })

assert.deepEqual(await host.sessions.updateQueue({
  sessionId: 's1',
  itemId: 'message-1',
  action: { kind: 'edit', content: [{ type: 'text', text: '修改后' }] },
}), { accepted: true })
const updateQueueCall = calls.find((call) => call.namespace === 'session' && call.method === 'updateQueue')
assert.deepEqual(updateQueueCall.args, {
  request: {
    sessionId: 's1',
    itemId: 'message-1',
    action: { kind: 'edit', content: [{ type: 'text', text: '修改后' }] },
  },
})

assert.deepEqual(await host.sessions.rename({ sessionId: 's1', title: '新名称' }), { accepted: true })
const renameCall = calls.find((call) => call.namespace === 'session' && call.method === 'rename')
assert.deepEqual(renameCall.args, { request: { sessionId: 's1', title: '新名称' } })

assert.deepEqual(await host.workspace.archiveSession({ sessionId: 's1' }), { accepted: true })
const archiveCall = calls.find((call) => call.namespace === 'workspace' && call.method === 'archiveSession')
assert.deepEqual(archiveCall.args, { request: { sessionId: 's1' } })

const workspaceStreamAbort = new AbortController()
const workspaceStream = await host.openWorkspaceStream(workspaceStreamAbort.signal)
const workspaceOpening = await workspaceStream[Symbol.asyncIterator]().next()
assert.equal(workspaceOpening.value.type, 'baseline')
assert.ok(calls.some((call) => call.namespace === 'workspace' && call.method === 'follow' && call.signal === workspaceStreamAbort.signal))
workspaceStreamAbort.abort()

await host.settings.update({ ns: 'permission', patch: { defaultPreset: 'ask' } })
const settingsCall = calls.find((call) => call.namespace === 'settings' && call.method === 'update')
assert.deepEqual(settingsCall.args, { ns: 'permission', patch: { defaultPreset: 'ask' } })
assert.equal((await host.permissionPresets.catalog()).defaultPreset, 'ask')
assert.deepEqual(calls.find((call) => call.namespace === 'permissionPresets').args, {})

assert.deepEqual(await host.schedule.catalog(), { items: [] })
assert.deepEqual(await host.schedule.list({ sessionId: 's1' }), { items: [] })
assert.deepEqual(await host.schedule.edit({ id: 'task-1', action: 'delete', expectedUpdatedAt: null }), { id: 'task-1', deleted: true })
assert.deepEqual(calls.find((call) => call.namespace === 'schedule' && call.method === 'catalog').args, {})
assert.deepEqual(await host.schedule.list({ limit: 100 }), { items: [], shown: 0, total: 0, limit: 100, offset: 0 })
assert.deepEqual(calls.find((call) => call.namespace === 'schedule' && call.method === 'list').args, { request: { limit: 100 } })
assert.deepEqual(calls.find((call) => call.namespace === 'schedule' && call.method === 'edit').args, { request: { id: 'task-1', action: 'delete', expectedUpdatedAt: null } })

assert.deepEqual(
  await host.goals.edit({ sessionId: 's1', ref: { id: 'goal-1', revision: 1 }, objective: '完成重构' }),
  { ref: { id: 'goal-1', revision: 2 } },
)
const goalCall = calls.find((call) => call.namespace === 'goals' && call.method === 'edit')
assert.deepEqual(goalCall.args, {
  agentId: 's1',
  ref: { id: 'goal-1', revision: 1 },
  request: { objective: '完成重构' },
})

assert.deepEqual(await host.workspace.list(), { items: [{ workspaceId: 'w1' }], archivedSessionIds: [] })
assert.deepEqual(await host.llm.providers(), {
  providers: [{ provider: 'deepseek', displayName: 'DeepSeek', settingsNs: 'deepseek', settingsPath: [] }],
})

const sessionModels = await host.sessions.models({ sessionId: 's1' })
assert.deepEqual(sessionModels.current, { provider: 'deepseek', model: 'chat' })
assert.equal(sessionModels.routable, true)

await host.commands.execute('s1', '/plan-toggle', [{ type: 'image', mediaType: 'image/png', data: 'AA==' }])
const commandExecuteCall = calls.find((call) => call.namespace === 'commands' && call.method === 'execute')
assert.deepEqual(commandExecuteCall.args, {
  agentId: 's1',
  line: '/plan-toggle',
  submittedAttachments: [{ type: 'image', mediaType: 'image/png', data: 'AA==' }],
})


const followAbort = new AbortController()
await host.openSessionStream('s1', followAbort.signal)
assert.deepEqual(calls.at(-1), { peer, namespace: 'session', method: 'follow',
  args: { request: { address: { kind: 'session', sessionId: 's1' }, maxMessages: 12, assistantStream: true } }, signal: followAbort.signal })
followAbort.abort()
await host.openControlStream(new AbortController().signal)
await host.speech.follow(new AbortController().signal)
const badHost = createDshHostAdapter({ invoke: async () => ({}), stream: async () => (async function* () {
  yield { type: 'snapshot', header: { id: 's1', version: 2 }, cursor: 0, records: [], projections: {} }
})() }, peer)
await assert.rejects(() => badHost.sessions.history({ sessionId: 's1' }), { code: 'unsupported-session-format' })

// Reading a snapshot must release its follow even with a caller-owned signal.
{
  const caller = new AbortController()
  let returned = false
  const snapshotHost = createDshHostAdapter({
    invoke: async () => ({}),
    stream: async call => ({
      [Symbol.asyncIterator]() { return this },
      async next() { return { done: false, value: { type: 'snapshot', header: { id: 's1', version: 4 },
        cursor: -1, records: [], projections: { asOfSeq: -1, values: {} } } } },
      async return() {
        assert.equal(call.signal.aborted, true)
        returned = true
        return { done: true }
      },
    }),
  }, peer)
  await snapshotHost.sessions.history({ sessionId: 's1' }, caller.signal)
  assert.equal(returned, true)
  assert.equal(caller.signal.aborted, false)
}

// 0.2.3-alpha.4 拆分只读接口。嵌入版可能缺少版本信息，成功后缓存每个接口的选择。
for (const [runtimeVersion, split] of [['0.2.2-rc.5', false], ['0.2.3-alpha.3', false],
  ['0.2.3-alpha.4', true], ['0.3.0-rc.1', true], [undefined, true], ['0.3.0-rc.1', false]]) {
  const calls = []
  const adapter = createDshHostAdapter({
    stream() {},
    async invoke({ namespace, method }) {
      const key = namespace + '/' + method
      calls.push(key)
      if (key === 'session/list') return { items: [] }
      if (key === (split ? 'models/catalog' : 'session/modelCatalog')) return { groups: [{ id: 'chat' }], failures: [] }
      if (key === (split ? 'desktopFiles/canOpen' : 'session/canOpenWorkspacePath')) return true
      throw Object.assign(new Error('missing'), { code: 'gateway/invocation-unavailable' })
    },
  }, peer, undefined, { runtimeVersion, agentDefaultModel: {
    currentSelection: () => ({ provider: 'test', model: 'chat' }),
  } })
  assert.equal((await adapter.describeHost()).defaultModel, 'chat')
  assert.ok(calls.every(key => !key.toLowerCase().includes('catalog')))
  assert.deepEqual((await adapter.llm.models()).groups, [{ id: 'chat' }])
  calls.length = 0
  assert.equal((await adapter.describeHost()).canOpenPath, true)
  await adapter.llm.models()
  assert.equal(calls.length, 3)
}
{
  const adapter = createDshHostAdapter({
    stream() {},
    async invoke({ namespace, method }) {
      if (namespace === 'models') throw Object.assign(new Error('denied'), { code: 'gateway/forbidden' })
      assert.notEqual(method, 'modelCatalog')
      return {}
    },
  }, peer, undefined, { runtimeVersion: '0.3.0-rc.1' })
  await assert.rejects(adapter.llm.models(), { code: 'gateway/forbidden' })
}

// 连接时无需目录；重载期间可读取当前选择，服务恢复后原连接应拿到真实目录。
for (const code of ['gateway/invocation-unavailable', 'gateway/definition-unavailable', 'gateway/service-unavailable']) {
  const calls = []
  let ready = false
  const selection = { provider: 'test', model: 'default' }
  const adapter = createDshHostAdapter({
    stream: gateway.stream,
    async invoke({ namespace, method }) {
      const key = namespace + '/' + method
      calls.push(key)
      if (key === 'session/list') return { items: [{}] }
      if (key === 'desktopFiles/canOpen') return true
      if (ready && key === 'models/catalog') return {
        default: selection, groups: [{ id: 'deepseek' }], failures: [], routableProviders: ['deepseek'],
      }
      throw Object.assign(new Error('missing'), { code })
    },
  }, peer, undefined, { runtimeVersion: '0.3.0-rc.5', agentDefaultModel: { currentSelection: () => selection } })
  const info = await adapter.describeHost()
  assert.deepEqual(calls, ['session/list', 'desktopFiles/canOpen'])
  assert.equal(info.attachedSessions, 1)
  assert.equal(info.defaultProvider, selection.provider)
  assert.equal(info.defaultModel, selection.model)
  const unavailable = await adapter.llm.models()
  assert.deepEqual(unavailable.groups, [])
  assert.equal(unavailable.failures.length, 1)
  const session = await adapter.sessions.models({ sessionId: 's1' })
  assert.deepEqual(session.current, { provider: 'deepseek', model: 'chat' })
  assert.equal(session.routable, false)
  assert.deepEqual(session.groups, [])
  ready = true
  assert.equal((await adapter.sessions.models({ sessionId: 's1' })).routable, true)
  assert.deepEqual(await adapter.llm.models(), { groups: [{ id: 'deepseek' }], failures: [] })
}

{
  const caller = new AbortController()
  const adapter = createDshHostAdapter({
    stream() {},
    async invoke() {
      caller.abort()
      throw Object.assign(new Error('missing'), { code: 'gateway/invocation-unavailable' })
    },
  }, peer)
  await assert.rejects(adapter.llm.models({}, caller.signal), { name: 'AbortError' })
}

// 0.2.2-rc.1 把 session/page 改名为 session/events。嵌入版可能缺少版本信息，成功后缓存选择。
for (const [runtimeVersion, available] of [['0.1.7-rc.1', 'page'], ['0.2.2-rc.1', 'events'], ['0.2.2-rc.5', 'events'],
  ['0.3.0-rc.4', 'events'], ['0.3.0-rc.4', 'page'], ['0.1.7-rc.1', 'events'], [undefined, 'events'], [undefined, 'page']]) {
  const renamed = runtimeVersion !== '0.1.7-rc.1'
  const expected = [renamed, !renamed].slice(0, available === (renamed ? 'events' : 'page') ? 1 : 2)
    .map(useNew => `session/${useNew ? 'events' : 'page'}`)
  const calls = []
  const adapter = createDshHostAdapter({
    async stream({ namespace, method }) {
      assert.equal(`${namespace}/${method}`, 'session/follow')
      return (async function* () {
        yield { type: 'snapshot', header: { version: 4, id: 's1' }, cursor: 9, records: [], hasMore: true,
          projections: { asOfSeq: 9, values: {} } }
      })()
    },
    async invoke({ namespace, method }) {
      const key = `${namespace}/${method}`
      calls.push(key)
      if (key === `session/${available}`) return { records: [{ type: 'event', event: { type: 'user/message', seq: 1, time: 1, data: {} } }], hasMore: false }
      throw Object.assign(new Error('missing'), { code: 'gateway/invocation-unavailable' })
    },
  }, peer, undefined, { runtimeVersion })
  const first = await adapter.sessions.history({ sessionId: 's1', beforeSeq: 5 })
  assert.equal(first.events[0].event.type, 'user/message')
  assert.deepEqual(calls, expected)
  calls.length = 0
  const second = await adapter.sessions.history({ sessionId: 's1', beforeSeq: 5 })
  assert.equal(second.events[0].event.type, 'user/message')
  assert.deepEqual(calls.filter(key => key !== 'session/follow'), [`session/${available}`])
}
{
  const adapter = createDshHostAdapter({
    async stream() {
      return (async function* () {
        yield { type: 'snapshot', header: { version: 4, id: 's1' }, cursor: 9, records: [], hasMore: true,
          projections: { asOfSeq: 9, values: {} } }
      })()
    },
    async invoke() {
      throw Object.assign(new Error('denied'), { code: 'gateway/forbidden' })
    },
  }, peer)
  await assert.rejects(adapter.sessions.history({ sessionId: 's1', beforeSeq: 5 }), { code: 'gateway/forbidden' })
}
console.log('DSH HOST ADAPTER TESTS PASSED')

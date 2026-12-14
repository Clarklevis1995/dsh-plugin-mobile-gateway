// Optional (agyTranslationEnabled): show dsh-agy-link translations in place of the
// assistant reply. The protocol cannot update a sent message, so the swap applies
// when an assistant/message is projected (live after the translation, history,
// snapshot). Without translation events nothing is noted and nothing changes.
export const TRANSLATION_EVENT = 'plugin:agy-link/translation'
export const TRANSLATION_MARK = '\n\n✦ Gemini 译文 · 原文：展开上方「思考过程 / Think」'
// shortcut: keeps the newest 500 translations per session and never drops sessions; raise or add an LRU over sessions if memory grows.
// shortcut: once a retranslation is evicted, an older translation of that reply on an older history page shows again; keep evicted seqs if that matters.
const MAX_PER_SESSION = 500

export function noteTranslation(store, sessionId, event, pageTranslations) {
  if (event?.type !== TRANSLATION_EVENT) return
  // Only persisted Session events have a sequence we can use to order translations.
  if (!Number.isSafeInteger(event.seq) || event.seq < 0) return
  const { messageId, text } = event.data || {}
  if (typeof messageId !== 'string' || !messageId || typeof text !== 'string' || !text.trim()) return
  const value = { text, seq: event.seq }
  // Preserve this page's best translation before the bounded cache can evict it.
  if (pageTranslations && !(pageTranslations.get(messageId)?.seq > event.seq)) pageTranslations.set(messageId, value)
  let map = store.get(sessionId)
  if (!map) store.set(sessionId, map = new Map())
  // Loading an older history page must not undo a later retranslation.
  if (map.get(messageId)?.seq > event.seq) return
  map.set(messageId, value)
  if (map.size > MAX_PER_SESSION) {
    let oldestId
    let oldestSeq = Infinity
    for (const [id, value] of map) {
      if (value.seq < oldestSeq) {
        oldestId = id
        oldestSeq = value.seq
      }
    }
    map.delete(oldestId)
  }
}

export function noteTranslations(store, sessionId, events) {
  const pageTranslations = new Map(store.get(sessionId))
  for (const event of events) noteTranslation(store, sessionId, event, pageTranslations)
  return new Map([[sessionId, pageTranslations]])
}

// The translated reply with its marker line, or undefined when none is known.
export function translatedText(store, sessionId, messageId) {
  const text = store.get(sessionId)?.get(messageId)?.text
  return text === undefined ? undefined : text + TRANSLATION_MARK
}

// Raw history events keep their DSH shape: replace the text blocks of an
// assistant/message with one translated block and expose the original through
// the App's existing, collapsed Think disclosure; retain every other block.
export function translateRawEvent(store, sessionId, event) {
  const message = event?.type === 'assistant/message' ? event.data?.message : undefined
  const text = translatedText(store, sessionId, message?.id)
  if (text === undefined || !Array.isArray(message.content)) return event
  const at = message.content.findIndex(block => block?.type === 'text')
  const original = message.content.filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text).join('')
  const content = message.content.filter(block => block?.type !== 'text')
  content.splice(at < 0 ? content.length : at, 0, { type: 'text', text })
  if (original) {
    const separator = content.some(block => block?.type === 'reasoning' && block.text)
      ? '\n\n---\n\n原有思考过程\n\n' : ''
    content.unshift({ type: 'reasoning', text: '查看原文\n\n' + original + separator })
  }
  return { ...event, data: { ...event.data, message: { ...message, content } } }
}

import { describe, expect, test } from 'bun:test'
import { parseStreamBuffer } from '../plugin/streaming/stream-parser.js'

// Mimics the AWS event-stream framing observed live from Kiro generateAssistantResponse
// for a thinking-capable model: reasoningContentEvent frames carry {"text":...},
// assistantResponseEvent frames carry {"content":...}.
function reasoningFrame(text: string): string {
  return `\u0000\u0000\u0000w\u0000\u0000\u0000[xxxx\u000b:event-type\u0007\u0000\u0015reasoningContentEvent\r:content-type\u0007\u0000\u0010application/json\r:message-type\u0007\u0000\u0005event${JSON.stringify(
    { text }
  )}xxxx`
}

function contentFrame(content: string): string {
  return `\u0000\u0000\u0000\u0080\u0000\u0000\u0000\\xxxx\u000b:event-type\u0007\u0000\u0016assistantResponseEvent\r:content-type\u0007\u0000\u0010application/json\r:message-type\u0007\u0000\u0005event${JSON.stringify(
    { content, modelId: 'claude-opus-4.8' }
  )}xxxx`
}

describe('parseStreamBuffer reasoning frames', () => {
  test('emits reasoning events for reasoningContentEvent {"text":...} frames', () => {
    const buffer = reasoningFrame('I') + reasoningFrame(' am thinking')
    const { events } = parseStreamBuffer(buffer)
    const reasoning = events.filter((e) => e.type === 'reasoning')
    expect(reasoning.map((e) => e.data)).toEqual(['I', ' am thinking'])
  })

  test('keeps reasoning and content frames distinct', () => {
    const buffer = reasoningFrame('let me think') + contentFrame('17 × 23 = ') + contentFrame('391')
    const { events } = parseStreamBuffer(buffer)
    expect(events.filter((e) => e.type === 'reasoning').map((e) => e.data)).toEqual([
      'let me think'
    ])
    expect(events.filter((e) => e.type === 'content').map((e) => e.data)).toEqual([
      '17 × 23 = ',
      '391'
    ])
  })

  test('does not classify a {"text":...} as reasoning without the event header', () => {
    // A bare text payload with no reasoningContentEvent marker nearby must not
    // be treated as reasoning (guards against misclassifying other frames).
    const buffer = `some preamble without markers ${JSON.stringify({ text: 'hi' })}`
    const { events } = parseStreamBuffer(buffer)
    expect(events.filter((e) => e.type === 'reasoning')).toEqual([])
  })
})

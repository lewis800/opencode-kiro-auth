import { describe, expect, it } from 'bun:test'
import { convertToOpenAI } from '../plugin/streaming/openai-converter.js'

describe('convertToOpenAI reasoning mapping', () => {
  it('emits reasoning_text for thinking_delta so the github-copilot SDK parser surfaces reasoning', () => {
    const chunk = convertToOpenAI(
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'thinking_delta', thinking: 'step one' }
      } as any,
      'conv-1',
      'claude-opus-4.8'
    )

    const delta = chunk.choices[0].delta
    // The @ai-sdk/github-copilot streaming parser reads `reasoning_text`,
    // not the generic openai-compatible `reasoning_content`.
    expect(delta.reasoning_text).toBe('step one')
    // Kept for cross-compatibility with openai-compatible consumers.
    expect(delta.reasoning_content).toBe('step one')
    expect(chunk.choices[0].finish_reason).toBeNull()
  })

  it('emits content for text_delta', () => {
    const chunk = convertToOpenAI(
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'hello' }
      } as any,
      'conv-1',
      'claude-opus-4.8'
    )

    const delta = chunk.choices[0].delta
    expect(delta.content).toBe('hello')
    expect(delta.reasoning_text).toBeUndefined()
  })
})

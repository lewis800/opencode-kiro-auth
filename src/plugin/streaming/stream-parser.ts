import { parseEventLine } from '../../infrastructure/transformers/event-stream-parser.js'

export function parseStreamBuffer(buffer: string): { events: any[]; remaining: string } {
  const events: any[] = []
  let remaining = buffer
  let searchStart = 0

  while (true) {
    const contentStart = remaining.indexOf('{"content":', searchStart)
    const nameStart = remaining.indexOf('{"name":', searchStart)
    const followupStart = remaining.indexOf('{"followupPrompt":', searchStart)
    const inputStart = remaining.indexOf('{"input":', searchStart)
    const stopStart = remaining.indexOf('{"stop":', searchStart)
    const contextUsageStart = remaining.indexOf('{"contextUsagePercentage":', searchStart)
    const textStart = remaining.indexOf('{"text":', searchStart)

    const candidates = [
      contentStart,
      nameStart,
      followupStart,
      inputStart,
      stopStart,
      contextUsageStart,
      textStart
    ].filter((pos) => pos >= 0)
    if (candidates.length === 0) break

    const jsonStart = Math.min(...candidates)
    if (jsonStart < 0) break

    let braceCount = 0
    let jsonEnd = -1
    let inString = false
    let escapeNext = false

    for (let i = jsonStart; i < remaining.length; i++) {
      const char = remaining[i]

      if (escapeNext) {
        escapeNext = false
        continue
      }

      if (char === '\\') {
        escapeNext = true
        continue
      }

      if (char === '"') {
        inString = !inString
        continue
      }

      if (!inString) {
        if (char === '{') {
          braceCount++
        } else if (char === '}') {
          braceCount--
          if (braceCount === 0) {
            jsonEnd = i
            break
          }
        }
      }
    }

    if (jsonEnd < 0) {
      remaining = remaining.substring(jsonStart)
      break
    }

    const jsonStr = remaining.substring(jsonStart, jsonEnd + 1)
    const parsed = parseEventLine(jsonStr)

    if (parsed) {
      if (parsed.content !== undefined && !parsed.followupPrompt) {
        events.push({ type: 'content', data: parsed.content })
      } else if (parsed.name && parsed.toolUseId) {
        events.push({
          type: 'toolUse',
          data: {
            name: parsed.name,
            toolUseId: parsed.toolUseId,
            input: parsed.input || '',
            stop: parsed.stop || false
          }
        })
      } else if (parsed.input !== undefined && !parsed.name) {
        events.push({
          type: 'toolUseInput',
          data: {
            input: parsed.input
          }
        })
      } else if (parsed.stop !== undefined && parsed.contextUsagePercentage === undefined) {
        events.push({
          type: 'toolUseStop',
          data: {
            stop: parsed.stop
          }
        })
      } else if (parsed.contextUsagePercentage !== undefined) {
        events.push({
          type: 'contextUsage',
          data: {
            contextUsagePercentage: parsed.contextUsagePercentage
          }
        })
      } else if (parsed.text !== undefined && isReasoningFrame(remaining, jsonStart)) {
        // Native reasoning frame: Kiro emits reasoningContentEvent with a
        // {"text":"..."} payload (distinct from assistantResponseEvent's
        // {"content":"..."}). Surface it as a reasoning event so the
        // transformer can map it to a thinking/reasoning delta.
        events.push({ type: 'reasoning', data: parsed.text })
      }
    }

    searchStart = jsonEnd + 1
    if (searchStart >= remaining.length) {
      remaining = ''
      break
    }
  }

  if (searchStart > 0 && remaining.length > 0) {
    remaining = remaining.substring(searchStart)
  }

  return { events, remaining }
}

/**
 * A bare {"text":"..."} payload is ambiguous on its own, so anchor on the AWS
 * event-stream `:event-type reasoningContentEvent` header that immediately
 * precedes the JSON for this frame. We look back a bounded window from the
 * JSON start to the nearest event-type marker.
 */
const REASONING_EVENT_TYPE = 'reasoningContentEvent'
const EVENT_TYPE_MARKER = ':event-type'

function isReasoningFrame(buffer: string, jsonStart: number): boolean {
  const windowStart = Math.max(0, jsonStart - 200)
  const header = buffer.slice(windowStart, jsonStart)
  const markerPos = header.lastIndexOf(EVENT_TYPE_MARKER)
  if (markerPos === -1) return false
  return header.indexOf(REASONING_EVENT_TYPE, markerPos) !== -1
}

export function findRealTag(buffer: string, tag: string): number {
  const codeBlockPattern = /```[\s\S]*?```/g
  const codeBlocks: Array<[number, number]> = []

  let match: RegExpExecArray | null
  while ((match = codeBlockPattern.exec(buffer)) !== null) {
    codeBlocks.push([match.index, match.index + match[0].length])
  }

  let pos = 0
  while ((pos = buffer.indexOf(tag, pos)) !== -1) {
    let inCodeBlock = false
    for (const [start, end] of codeBlocks) {
      if (pos >= start && pos < end) {
        inCodeBlock = true
        break
      }
    }
    if (!inCodeBlock) {
      return pos
    }
    pos += tag.length
  }

  return -1
}

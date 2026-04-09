import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { KIRO_CONSTANTS } from '../constants'
import { getWindowsDesktopProfilePath } from './sync/kiro-cli-profile'
import type { KiroAuthDetails } from './types'

type OpenCodeModelConfig = {
  id?: string
  name?: string
  limit?: {
    context: number
    output: number
  }
  modalities?: {
    input: Array<'text' | 'audio' | 'image' | 'video' | 'pdf'>
    output: Array<'text' | 'audio' | 'image' | 'video' | 'pdf'>
  }
  variants?: Record<string, { thinkingConfig: { thinkingBudget: number } }>
}

type OpenCodeConfig = {
  provider?: Record<string, { models?: Record<string, OpenCodeModelConfig>; name?: string }>
}

type KiroAvailableModel = {
  description?: string
  modelId?: string
  modelName?: string
  supportedInputTypes?: string[]
  tokenLimits?: {
    maxInputTokens?: number
    maxOutputTokens?: number
  }
}

const THINKING_VARIANTS = {
  low: { thinkingConfig: { thinkingBudget: 8192 } },
  medium: { thinkingConfig: { thinkingBudget: 16384 } },
  max: { thinkingConfig: { thinkingBudget: 32768 } }
} as const

const FALLBACK_MODELS: KiroAvailableModel[] = [
  {
    modelId: 'auto',
    modelName: 'Auto',
    description: 'Models chosen by task for optimal usage and consistent quality',
    supportedInputTypes: ['TEXT', 'IMAGE'],
    tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 64000 }
  },
  {
    modelId: 'claude-opus-4.6',
    modelName: 'Claude Opus 4.6',
    supportedInputTypes: ['TEXT', 'IMAGE'],
    tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 64000 }
  },
  {
    modelId: 'claude-sonnet-4.6',
    modelName: 'Claude Sonnet 4.6',
    supportedInputTypes: ['TEXT', 'IMAGE'],
    tokenLimits: { maxInputTokens: 1000000, maxOutputTokens: 64000 }
  },
  {
    modelId: 'claude-opus-4.5',
    modelName: 'Claude Opus 4.5',
    supportedInputTypes: ['TEXT', 'IMAGE'],
    tokenLimits: { maxInputTokens: 200000, maxOutputTokens: 64000 }
  },
  {
    modelId: 'claude-sonnet-4.5',
    modelName: 'Claude Sonnet 4.5',
    supportedInputTypes: ['TEXT', 'IMAGE'],
    tokenLimits: { maxInputTokens: 200000, maxOutputTokens: 64000 }
  },
  {
    modelId: 'claude-sonnet-4',
    modelName: 'Claude Sonnet 4',
    supportedInputTypes: ['TEXT', 'IMAGE'],
    tokenLimits: { maxInputTokens: 200000, maxOutputTokens: 64000 }
  }
]

const PREFERRED_MODEL_KEYS: Record<string, string> = {
  auto: 'auto',
  'claude-haiku-4.5': 'claude-haiku-4-5',
  'claude-sonnet-4.5': 'claude-sonnet-4-5',
  'claude-sonnet-4.5-1m': 'claude-sonnet-4-5-1m',
  'claude-sonnet-4.6': 'claude-sonnet-4-6',
  'claude-sonnet-4.6-1m': 'claude-sonnet-4-6-1m',
  'claude-opus-4.5': 'claude-opus-4-5',
  'claude-opus-4.6': 'claude-opus-4-6',
  'claude-opus-4.6-1m': 'claude-opus-4-6-1m',
  'claude-sonnet-4': 'claude-sonnet-4',
  QWEN3_CODER_480B_A35B_1_0: 'qwen3-coder-480b'
}

function toProviderModelKey(rawModelId: string): string {
  return PREFERRED_MODEL_KEYS[rawModelId] || rawModelId
}

function supportsThinkingVariant(modelKey: string, rawModelId: string): boolean {
  const thinkingKeys = new Set([
    'claude-haiku-4-5',
    'claude-sonnet-4-5',
    'claude-sonnet-4-5-1m',
    'claude-sonnet-4-6',
    'claude-sonnet-4-6-1m',
    'claude-opus-4-5',
    'claude-opus-4-6',
    'claude-opus-4-6-1m',
    'kimi-k2'
  ])

  return thinkingKeys.has(modelKey) && rawModelId !== 'auto'
}

function toModalities(
  supportedInputTypes: string[] | undefined
): OpenCodeModelConfig['modalities'] | undefined {
  if (!supportedInputTypes?.length) {
    return { input: ['text'], output: ['text'] }
  }

  const mapped = supportedInputTypes
    .map((value) => value.toLowerCase())
    .filter((value): value is 'text' | 'audio' | 'image' | 'video' | 'pdf' =>
      ['text', 'audio', 'image', 'video', 'pdf'].includes(value)
    )

  return {
    input: mapped.length > 0 ? mapped : ['text'],
    output: ['text']
  }
}

function toModelConfig(model: KiroAvailableModel): OpenCodeModelConfig | null {
  if (!model.modelId?.trim()) return null

  return {
    id: model.modelId,
    name: model.modelName || model.modelId,
    limit: {
      context: model.tokenLimits?.maxInputTokens || 200000,
      output: model.tokenLimits?.maxOutputTokens || 64000
    },
    modalities: toModalities(model.supportedInputTypes)
  }
}

export function buildProviderModels(
  models: KiroAvailableModel[]
): Record<string, OpenCodeModelConfig> {
  const entries = models
    .map((model) => {
      const config = toModelConfig(model)
      if (!config || !model.modelId) return []

      const modelKey = toProviderModelKey(model.modelId)
      const result: Array<[string, OpenCodeModelConfig]> = [[modelKey, config]]

      if (supportsThinkingVariant(modelKey, model.modelId)) {
        result.push([
          `${modelKey}-thinking`,
          {
            ...config,
            name: `${config.name} Thinking`,
            variants: THINKING_VARIANTS
          }
        ])
      }

      return result
    })
    .flat()

  return Object.fromEntries(entries)
}

export function parseListAvailableModelsLogLine(
  line: string
): { models: KiroAvailableModel[]; defaultModel?: KiroAvailableModel } | null {
  if (!line.includes('ListAvailableModelsCommand')) return null

  const jsonStart = line.indexOf('{')
  if (jsonStart === -1) return null

  try {
    const parsed = JSON.parse(line.slice(jsonStart))
    const output = parsed?.output
    if (!output || !Array.isArray(output.models)) return null

    return {
      models: output.models,
      defaultModel: output.defaultModel || undefined
    }
  } catch {
    return null
  }
}

function getMountedWindowsUsersRoots(): string[] {
  const mountsRoot = '/mnt'
  if (!existsSync(mountsRoot)) return []

  return readdirSync(mountsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(mountsRoot, entry.name, 'Users'))
    .filter((candidate) => existsSync(candidate))
}

function getKiroLogRoots(): string[] {
  const roots = new Set<string>()

  roots.add(join(homedir(), '.config', 'Kiro', 'logs'))

  const windowsProfile = getWindowsDesktopProfilePath()
  const roamingKiro = windowsProfile.replace(
    /User\/globalStorage\/kiro\.kiroagent\/profile\.json$/,
    ''
  )
  roots.add(join(roamingKiro, 'logs'))

  for (const usersRoot of getMountedWindowsUsersRoots()) {
    for (const entry of readdirSync(usersRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      roots.add(join(usersRoot, entry.name, 'AppData', 'Roaming', 'Kiro', 'logs'))
    }
  }

  return [...roots].filter((candidate) => existsSync(candidate))
}

function getLatestQClientLogs(): string[] {
  const candidates: Array<{ path: string; mtimeMs: number }> = []

  for (const root of getKiroLogRoots()) {
    for (const timestampDir of readdirSync(root, { withFileTypes: true })) {
      if (!timestampDir.isDirectory()) continue
      const logPath = join(
        root,
        timestampDir.name,
        'window1',
        'exthost',
        'kiro.kiroAgent',
        'q-client.log'
      )
      if (!existsSync(logPath)) continue
      candidates.push({ path: logPath, mtimeMs: statSync(logPath).mtimeMs })
    }
  }

  return candidates.sort((a, b) => b.mtimeMs - a.mtimeMs).map((candidate) => candidate.path)
}

function discoverModelsFromLogs(): KiroAvailableModel[] | null {
  for (const logPath of getLatestQClientLogs()) {
    const lines = readFileSync(logPath, 'utf-8').split(/\r?\n/)
    for (let index = lines.length - 1; index >= 0; index--) {
      const line = lines[index]
      if (!line) continue
      const parsed = parseListAvailableModelsLogLine(line)
      if (parsed?.models?.length) {
        return parsed.models
      }
    }
  }

  return null
}

export async function fetchAvailableModels(auth: KiroAuthDetails): Promise<KiroAvailableModel[]> {
  const models: KiroAvailableModel[] = []
  let nextToken: string | undefined

  do {
    const url = new URL(`https://q.${auth.region}.amazonaws.com/ListAvailableModels`)
    url.searchParams.set('origin', 'AI_EDITOR')
    if (auth.profileArn) url.searchParams.set('profileArn', auth.profileArn)
    if (nextToken) url.searchParams.set('nextToken', nextToken)

    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${auth.access}`,
        'Content-Type': 'application/json',
        'x-amzn-kiro-agent-mode': 'vibe',
        'x-amz-user-agent': `aws-sdk-js/${KIRO_CONSTANTS.SDK_VERSION} ${KIRO_CONSTANTS.USER_AGENT}`,
        'user-agent': `aws-sdk-js/${KIRO_CONSTANTS.SDK_VERSION} ${KIRO_CONSTANTS.USER_AGENT}`,
        'amz-sdk-request': 'attempt=1; max=1'
      }
    })

    if (!res.ok) {
      throw new Error(`Status: ${res.status}: ${await res.text()}`)
    }

    const data = (await res.json()) as { models?: KiroAvailableModel[]; nextToken?: string }
    models.push(...(data.models || []))
    nextToken = data.nextToken
  } while (nextToken)

  return models
}

export async function discoverAvailableModels(
  auth?: KiroAuthDetails | null
): Promise<KiroAvailableModel[]> {
  if (auth) {
    try {
      const models = await fetchAvailableModels(auth)
      if (models.length > 0) return models
    } catch {
      // Fall back to the most recent Kiro desktop model listing if the live API rejects the request.
    }
  }

  return discoverModelsFromLogs() || FALLBACK_MODELS
}

export async function syncKiroProviderConfig(
  config: OpenCodeConfig,
  providerId: string,
  auth?: KiroAuthDetails | null
): Promise<void> {
  const models = await discoverAvailableModels(auth)

  if (!config.provider) config.provider = {}
  if (!config.provider[providerId]) config.provider[providerId] = { name: 'Kiro' }

  config.provider[providerId].name = config.provider[providerId].name || 'Kiro'
  config.provider[providerId].models = buildProviderModels(models)
}

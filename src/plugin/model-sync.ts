import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { KIRO_CONSTANTS } from '../constants'
import { kiroFetch } from '../kiro/fetch'
import { registerModel } from './model-registry'
import { getWindowsDesktopProfilePath } from './sync/kiro-cli-profile'
import type { KiroAuthDetails, ManagedAccount } from './types'

type OpenCodeModelConfig = {
  id?: string
  name?: string
  provider?: {
    npm?: string
  }
  /**
   * Declares the model can emit reasoning. OpenCode gates reasoning
   * rendering on this flag (capabilities.reasoning); without it, reasoning
   * stream parts are silently dropped even when the provider emits them.
   */
  reasoning?: boolean
  /**
   * Tells OpenCode's openai-compatible parser which streaming delta field
   * carries reasoning. Kiro streams reasoning as `reasoning_content`, so the
   * parser only surfaces it when this is set; `reasoning: true` alone is not
   * enough (the parser checks capabilities.interleaved.field).
   */
  interleaved?: true | { field: 'reasoning' | 'reasoning_content' | 'reasoning_details' }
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

const EFFORT_BUDGET_FRACTION: Record<string, number> = {
  low: 0.25,
  medium: 0.5,
  high: 0.75,
  xhigh: 0.9,
  max: 1.0
}

const HAIKU_55_MODEL_ID = 'claude-haiku-5.5'
const HAIKU_55_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

type OpenCodeConfig = {
  provider?: Record<
    string,
    { models?: Record<string, OpenCodeModelConfig>; name?: string; npm?: string }
  >
}

type KiroThinkingFieldSchema = {
  properties?: {
    thinking?: unknown
    output_config?: {
      properties?: {
        effort?: {
          enum?: string[]
          default?: string
        }
      }
    }
    max_tokens?: {
      minimum?: number
      maximum?: number
    }
  }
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
  additionalModelRequestFieldsSchema?: KiroThinkingFieldSchema | null
}

type ThinkingCapability = {
  effortEnum: string[]
  defaultEffort?: string
  maxTokens?: number
}

export function selectModelCatalogAccount(
  accounts: ManagedAccount[],
  now = Date.now()
): ManagedAccount | null {
  return (
    accounts.find(
      (account) =>
        account.isHealthy && account.accessToken && account.profileArn && account.expiresAt > now
    ) || null
  )
}

/**
 * Reads native thinking capability directly from the model's
 * additionalModelRequestFieldsSchema as returned by ListAvailableModels.
 * A model supports thinking iff the schema declares a `thinking` property.
 * Returns null when the model cannot think (schema null or no thinking prop).
 */
export function getThinkingCapability(model: KiroAvailableModel): ThinkingCapability | null {
  const schema = model.additionalModelRequestFieldsSchema
  // shortcut: Kiro omits Haiku's effort metadata; recheck when its catalog publishes it.
  if (!schema && model.modelId === HAIKU_55_MODEL_ID) {
    return { effortEnum: HAIKU_55_EFFORTS, defaultEffort: 'medium' }
  }
  if (!schema || schema.properties?.thinking == null) return null

  const effort = schema.properties?.output_config?.properties?.effort
  return {
    effortEnum: effort?.enum?.length ? effort.enum : ['low', 'medium', 'high'],
    defaultEffort: effort?.default,
    maxTokens: schema.properties?.max_tokens?.maximum
  }
}

const DEFAULT_THINKING_MAX_TOKENS = 32768

/**
 * Builds OpenCode thinking variants from the model's native effort enum.
 * Each effort level maps to a thinkingBudget derived from the model's
 * advertised max_tokens, so newer models with larger budgets scale up
 * automatically instead of using hardcoded numbers.
 */
function buildThinkingVariants(
  capability: ThinkingCapability
): Record<string, { thinkingConfig: { thinkingBudget: number } }> {
  const maxTokens = capability.maxTokens || DEFAULT_THINKING_MAX_TOKENS
  const variants: Record<string, { thinkingConfig: { thinkingBudget: number } }> = {}

  for (const effort of capability.effortEnum) {
    const fraction = EFFORT_BUDGET_FRACTION[effort] ?? 0.5
    variants[effort] = {
      thinkingConfig: { thinkingBudget: Math.max(1024, Math.floor(maxTokens * fraction)) }
    }
  }

  return variants
}

const KIRO_AI_SDK_PROVIDER = '@ai-sdk/github-copilot'

/**
 * Derives the OpenCode provider model key from a native Kiro model id.
 * Kiro ids use dots for versions (claude-opus-4.8); OpenCode keys use dashes
 * (claude-opus-4-8). This is the inverse of resolveRegisteredModel's lookup.
 */
function toProviderModelKey(rawModelId: string): string {
  return rawModelId.replace(/\./g, '-')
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
    provider: {
      npm: KIRO_AI_SDK_PROVIDER
    },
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
      registerModel(modelKey, model.modelId)

      const capability = model.modelId === 'auto' ? null : getThinkingCapability(model)

      // Thinking-capable Kiro models stream native reasoning even on the base
      // (non -thinking) id, so the base config must also declare reasoning or
      // OpenCode drops those parts. The interleaved field tells the
      // openai-compatible parser that reasoning arrives as `reasoning_content`.
      const baseConfig: OpenCodeModelConfig = capability
        ? { ...config, reasoning: true, interleaved: { field: 'reasoning_content' } }
        : config
      const result: Array<[string, OpenCodeModelConfig]> = [[modelKey, baseConfig]]

      if (capability) {
        result.push([
          `${modelKey}-thinking`,
          {
            ...config,
            name: `${config.name} Thinking`,
            reasoning: true,
            interleaved: { field: 'reasoning_content' },
            variants: buildThinkingVariants(capability)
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

    const res = await kiroFetch(url.toString(), {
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

  return discoverModelsFromLogs() || []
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
  config.provider[providerId].npm = KIRO_AI_SDK_PROVIDER
  config.provider[providerId].models = buildProviderModels(models)
}

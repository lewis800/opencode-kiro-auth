import { buildProviderModels } from './model-sync.js'

type DiscoveredModel = Parameters<typeof buildProviderModels>[0][number]
type V1Model = ReturnType<typeof buildProviderModels>[string]

export interface V2Model {
  id: string
  modelID: string
  providerID: string
  name: string
  package: string
  capabilities: { tools: boolean; input: string[]; output: string[] }
  compatibility?: { reasoningField: string }
  time: { released: number }
  cost: []
  status: 'active'
  enabled: boolean
  limit: { context: number; output: number }
  variants: Array<{ id: string; body?: Record<string, unknown> }>
}

const OPENAI_COMPATIBLE_PACKAGE = '@opencode/ai/providers/openai-compatible'

/** Convert Kiro's dynamic model catalog to the Promise API model metadata. */
export function buildV2Models(models: DiscoveredModel[], providerID: string): V2Model[] {
  const source = buildProviderModels(models)

  return Object.entries(source).map(([id, model]) => {
    const modelInfo = model as V1Model
    const config = modelInfo as V1Model & {
      reasoning?: boolean
      modalities?: { input?: string[]; output?: string[] }
      variants?: Record<string, Record<string, unknown>>
    }

    return {
      id,
      // Preserve the discovered OpenCode key so the existing runtime registry
      // resolves it back to Kiro's dotted native model ID in RequestHandler.
      modelID: id,
      providerID,
      name: config.name || id,
      package: OPENAI_COMPATIBLE_PACKAGE,
      capabilities: {
        tools: true,
        input: config.modalities?.input || ['text'],
        output: config.modalities?.output || ['text']
      },
      ...(config.reasoning ? { compatibility: { reasoningField: 'reasoning_content' } } : {}),
      time: { released: 0 },
      cost: [],
      status: 'active',
      enabled: true,
      limit: config.limit || { context: 200000, output: 64000 },
      variants: Object.entries(config.variants || {}).map(([variantID, variant]) => ({
        id: variantID,
        body: { providerOptions: variant }
      }))
    }
  })
}

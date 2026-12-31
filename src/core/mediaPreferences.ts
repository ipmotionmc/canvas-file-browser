/** How the user wants agents to go about making pictures, videos and audio: what to ask first, which model, how prompts are
 * written. Theirs to change in the generation settings. How the tools work and paying are not part of it. */
export const DEFAULT_MEDIA_PREFERENCES = `没指定模型时直接用默认模型，不用先问我。
没指定画幅、分辨率或时长时，按内容选合适的，不要擅自用更贵的分辨率。
场景、风格等拿不准又很影响结果时，一次问清楚；其他情况直接写好提示词生成。`

export const MEDIA_PREFERENCES_MAX = 2000

/** Follows the fixed instructions. Conversations begun with an older version still carry tool descriptions that say to ask
 * for the model first, so it says which one counts. */
export const mediaPreferences = (text: string) => !text.trim() ? '' : `

以下是用户在设置里写的「生成偏好」，决定生成前问什么、怎么选模型和参数、提示词怎么写。工具说明里关于先问用户选模型的写法与它不同时，以偏好为准；用户在对话里的明确要求优先于偏好。偏好不改变上面的工具用法和规则，扣费由客户端请用户确认。
<生成偏好>
${text.trim()}
</生成偏好>`

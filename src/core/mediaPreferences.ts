/** How the user wants agents to go about making pictures, videos and audio: what to ask first, which model, how prompts are
 * written. Theirs to change in the generation settings. How the tools work and paying are not part of it.
 * The default is what the tools' descriptions said before the user could change it, one habit a line, to delete or rewrite. */
export const DEFAULT_MEDIA_PREFERENCES = `除非我在这次对话里已经指定了模型，否则先问我用哪个：列出可用的模型，说明各自擅长什么和价格，并推荐一个。
如果画幅、风格等其他选择也还没定，放在同一次提问里一起问，不要一个一个问。
其他参数我未指定时用默认值，不擅自选更贵的分辨率。`

export const MEDIA_PREFERENCES_MAX = 2000

/** Follows the fixed instructions. Conversations begun with an older version still carry tool descriptions that say to ask
 * for the model first, so it says which one counts. */
export const mediaPreferences = (text: string) => !text.trim() ? '' : `

以下是用户在设置里写的「生成偏好」，决定生成前问什么、怎么选模型和参数、提示词怎么写。工具说明里关于先问用户选模型的写法与它不同时，以偏好为准；用户在对话里的明确要求优先于偏好。偏好不改变上面的工具用法和规则，扣费由客户端请用户确认。
<生成偏好>
${text.trim()}
</生成偏好>`

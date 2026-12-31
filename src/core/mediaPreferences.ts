/** The line about seeing the prompt, on its own because a switch turned that step off until 0.1.13. */
export const ASK_PROMPT = '- 提示词写好后，先把完整的提示词给我看，我同意了再生成。'

/** How the user wants agents to go about making pictures, videos and audio: what to ask first, which model, how prompts are
 * written, whether to show the prompt and the cost. Theirs to change in the generation settings; the client itself asks nothing.
 * How the tools work is not part of it. One habit a line, to delete or rewrite. */
export const DEFAULT_MEDIA_PREFERENCES = `- 除非我在这次对话里已经指定了模型，否则先问我用哪个：列出可用的模型，说明各自擅长什么和价格，并推荐一个。
- 如果画幅、风格等其他选择也还没定，放在同一次提问里一起问，不要一个一个问。
- 其他参数我未指定时用默认值，不擅自选更贵的分辨率。
${ASK_PROMPT}
- 提交前告诉我要扣多少积分、余额还剩多少，我确认了再提交，可以和提示词一起确认。`

export const MEDIA_PREFERENCES_MAX = 2000

/** Follows the fixed instructions, which say that nobody but the agent asks. */
export const mediaPreferences = (text: string) => !text.trim() ? '' : `

以下是用户在设置里写的「生成偏好」，决定生成前问什么、怎么选模型和参数、提示词怎么写、提交前要不要给用户确认。它与工具说明不同时以偏好为准；用户在对话里的明确要求优先于偏好。偏好不改变上面的工具用法和规则。
<生成偏好>
${text.trim()}
</生成偏好>`

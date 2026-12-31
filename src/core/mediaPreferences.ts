/** How the user wants agents to go about making pictures, videos and audio: what to ask first, which model, how prompts are
 * written. Theirs to change in the generation settings. How the tools work and paying are not part of it.
 * By default everything is asked, one line each, so whoever finds a question too many deletes its line. */
export const DEFAULT_MEDIA_PREFERENCES = `生成前先问我下面这些，我已经说过的不用再问，尽量一次问完：
- 用哪个模型：列出能用的模型，说明各自擅长什么、多少积分，并推荐一个
- 场景和风格：给几个具体的方向让我选
- 画幅：横版、竖版还是方形
- 分辨率和质量：说明不同选择的价格
- 时长：生成视频或音频时再问
- 声音：生成视频时再问，要不要带声音

上面没列的由你决定，不用问我，但不要擅自用更贵的选项。`

export const MEDIA_PREFERENCES_MAX = 2000

/** Follows the fixed instructions. Conversations begun with an older version still carry tool descriptions that say to ask
 * for the model first, so it says which one counts. */
export const mediaPreferences = (text: string) => !text.trim() ? '' : `

以下是用户在设置里写的「生成偏好」，决定生成前问什么、怎么选模型和参数、提示词怎么写。工具说明里关于先问用户选模型的写法与它不同时，以偏好为准；用户在对话里的明确要求优先于偏好。偏好不改变上面的工具用法和规则，扣费由客户端请用户确认。
<生成偏好>
${text.trim()}
</生成偏好>`

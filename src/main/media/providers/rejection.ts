/** Turn the gateway's error code into advice. The raw message may quote links or prompts and stays private. */
export function rejectionReason(code: unknown): string | undefined {
  if (typeof code !== 'string') return
  // The model read the prompt as an edit or an extension, which must keep the shape of its input.
  if (code.startsWith('InvalidParameter.TaskType')) return '模型将本次任务识别为编辑或延长视频。请把画幅改为自适应，编辑时还需把时长改为自动'
  if (code.endsWith('.PolicyViolation')) return '内容可能涉及版权限制，请调整提示词或参考素材'
  if (code.endsWith('.PrivacyInformation')) return '参考素材可能包含真人肖像或隐私信息，请更换素材'
  if (!/SensitiveContentDetected|RiskDetection/.test(code)) return
  if (code.startsWith('Output')) return '生成结果未通过内容审核，请调整提示词后重新生成'
  return '提示词或参考素材未通过内容审核，请修改后重新生成'
}

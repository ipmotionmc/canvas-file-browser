package main

import (
	"encoding/json"
	"strings"
)

// rejectionReason turns an Ark error code into advice. The upstream message may quote prompts or links, so it stays in the log.
func rejectionReason(code string) string {
	switch {
	// The model read the prompt as an edit or an extension, which must keep the shape of its input.
	case strings.HasPrefix(code, "InvalidParameter.TaskType"):
		return "模型将本次任务识别为编辑或延长视频。请把画幅改为自适应，编辑时还需把时长改为自动"
	case strings.HasSuffix(code, ".PolicyViolation"):
		return "内容可能涉及版权限制，请调整提示词或参考素材"
	case strings.HasSuffix(code, ".PrivacyInformation"):
		return "参考素材可能包含真人肖像或隐私信息，请更换素材"
	case !strings.Contains(code, "SensitiveContentDetected") && !strings.Contains(code, "RiskDetection"):
		return ""
	case strings.HasPrefix(code, "Output"):
		return "生成结果未通过内容审核，请调整提示词后重新生成"
	}
	return "提示词或参考素材未通过内容审核，请修改后重新生成"
}

func rejectionIn(body []byte) string {
	var reply struct {
		Code  any `json:"code"`
		Error struct {
			Code any `json:"code"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &reply) != nil {
		return ""
	}
	code, ok := reply.Error.Code.(string)
	if !ok {
		code, _ = reply.Code.(string)
	}
	return rejectionReason(code)
}

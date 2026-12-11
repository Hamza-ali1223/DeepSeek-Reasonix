package computer

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"reasonix/internal/base/textutil"
)

type driverStatus struct {
	Effect   string          `json:"effect"`
	Code     string          `json:"code"`
	Hint     string          `json:"hint"`
	Reason   string          `json:"reason"`
	NextCall *DriverNextCall `json:"next_call"`
	Error    *struct {
		Code   string `json:"code"`
		Hint   string `json:"hint"`
		Reason string `json:"reason"`
	} `json:"error"`
}

func checkDriverResult(result DriverResult) error {
	var status driverStatus
	if len(result.Structured) > 0 {
		if err := json.Unmarshal(result.Structured, &status); err != nil {
			return fail(CodeFailed, "invalid CUA structured result")
		}
	}
	if !result.IsError && status.Effect != "refused" {
		return nil
	}
	// The hint is next-step guidance and never stands in for the refusal's own
	// cause, which reads from reason fields or falls back to prose content.
	hint, call := status.Hint, status.NextCall
	code, reason := status.Code, status.Reason
	if status.Error != nil {
		if status.Error.Code != "" {
			code = status.Error.Code
		}
		if hint == "" {
			hint = status.Error.Hint
		}
		if status.Error.Reason != "" {
			reason = status.Error.Reason
		}
	}
	if reason == "" {
		if i := slices.IndexFunc(result.Content, func(c DriverContent) bool { return c.Type == "text" && c.Text != "" }); i >= 0 {
			reason = result.Content[i].Text
		}
	}
	detail := "CUA refused the operation"
	if code != "" {
		detail += " (" + ShownBundle(code) + ")"
	}
	if reason != "" {
		bounded, _ := textutil.BoundLiteral(reason, textutil.PreviewLimit{Graphemes: 2048, Lines: 1})
		detail += ": " + fmt.Sprintf("%q", strings.TrimSpace(bounded))
	}
	detail += nextGuidance(hint, call)
	return &Failure{Code: CodeDriverRefused, Detail: detail}
}

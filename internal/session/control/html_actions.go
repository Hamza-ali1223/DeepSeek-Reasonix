package control

import (
	"encoding/json"
	"strings"

	"reasonix/internal/base/secrets"
	"reasonix/internal/contract/htmlspec"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/surfacespec"
)

type actionTarget interface {
	id() string
	display(actionID string, values json.RawMessage) string
	validateValues(actionID string, raw json.RawMessage) (json.RawMessage, error)
}

type surfaceActionTarget struct {
	spec *surfacespec.Spec
}

func (t surfaceActionTarget) id() string { return t.spec.ID() }

func (t surfaceActionTarget) display(actionID string, _ json.RawMessage) string {
	for _, action := range t.spec.Actions() {
		if action.ActionID == actionID {
			return action.Label
		}
	}
	return t.spec.Title
}

func (t surfaceActionTarget) validateValues(actionID string, raw json.RawMessage) (json.RawMessage, error) {
	values, err := t.spec.ActionValues(actionID, raw)
	if err != nil {
		return nil, err
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return nil, surfacespec.ErrValueInvalid
	}
	return encoded, nil
}

type htmlActionTarget struct {
	spec *htmlspec.Spec
}

func (t htmlActionTarget) id() string { return t.spec.ID() }

func (t htmlActionTarget) display(_ string, raw json.RawMessage) string {
	var envelope struct {
		Label string `json:"label"`
	}
	if json.Unmarshal(raw, &envelope) == nil {
		if label := strings.TrimSpace(envelope.Label); label != "" {
			if len(label) > htmlspec.MaxTitleBytes {
				label = label[:htmlspec.MaxTitleBytes]
			}
			return label
		}
	}
	return t.spec.Title
}

func (t htmlActionTarget) validateValues(actionID string, raw json.RawMessage) (json.RawMessage, error) {
	if actionID != htmlspec.ActionID {
		return nil, surfacespec.ErrValueInvalid
	}
	out, err := htmlspec.ValidateAndRedactInput(raw, secrets.RedactCredentials)
	if err != nil {
		return nil, surfacespec.ErrValueInvalid
	}
	return out, nil
}

func (c *Controller) hasNativeCanvas() bool {
	if c == nil {
		return false
	}
	registry := c.mcp.registry()
	if registry == nil {
		return false
	}
	t, ok := registry.Get(htmlspec.ToolName)
	if !ok {
		return false
	}
	nc, ok := t.(interface{ NativeCanvas() bool })
	return ok && nc.NativeCanvas()
}

func (c *Controller) actionTarget(callID string) (actionTarget, error) {
	if c.executor == nil || (!c.NativeSurfaces() && !c.hasNativeCanvas()) {
		return nil, surfacespec.ErrExpired
	}
	history := c.History()
	var sSpec *surfacespec.Spec
	var hSpec *htmlspec.Spec
	complete := false
	matches := 0
	for _, message := range history {
		for _, call := range message.ToolCalls {
			if call.ID == callID {
				matches++
				args := call.ExecutionArguments()
				if s, err := surfacespec.FromCall(call.Name, call.ResolvedName, args); err == nil {
					sSpec = s
				} else if h, err := htmlspec.FromCall(call.Name, call.ResolvedName, args); err == nil {
					hSpec = h
				}
			}
		}
		if message.Role == provider.RoleTool && message.ToolCallID == callID {
			var result struct {
				Nonblocking bool `json:"nonblocking"`
			}
			complete = message.ToolFailure == nil && !message.LocalOnly && json.Unmarshal([]byte(message.Content), &result) == nil && result.Nonblocking
		}
	}
	if matches != 1 || !complete {
		return nil, surfacespec.ErrExpired
	}
	if sSpec != nil && len(sSpec.Actions()) > 0 {
		sSpec.Redact(secrets.RedactCredentials)
		if err := sSpec.Validate(); err != nil {
			return nil, err
		}
		return surfaceActionTarget{spec: sSpec}, nil
	}
	if hSpec != nil && hSpec.ReturnInput {
		hSpec.Redact(secrets.RedactCredentials)
		if err := hSpec.NormalizeAndValidate(); err != nil {
			return nil, surfacespec.ErrValueInvalid
		}
		return htmlActionTarget{spec: hSpec}, nil
	}
	return nil, surfacespec.ErrExpired
}

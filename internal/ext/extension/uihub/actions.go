package uihub

import (
	"context"
	"fmt"
	"regexp"
	"strings"

	"reasonix/internal/base/secrets"
	"reasonix/internal/contract/event"
	"reasonix/internal/ext/extension/protocol"
)

// actionIDPattern freezes the public action ID contract: lowercase, digits,
// and dashes only, so actions compose cleanly into /<plugin>:<action> names.
var actionIDPattern = regexp.MustCompile(`^[a-z0-9-]+$`)

// ValidActionID reports whether id is a well-formed extension action ID.
func ValidActionID(id string) bool {
	return actionIDPattern.MatchString(id)
}

func invalidActionIDError(id string) error {
	return &protocol.ProtocolError{
		Reason:  protocol.ErrInvalidParams,
		Message: fmt.Sprintf("invalid action id %q", id),
	}
}

func validateViewActionIDs(nodes []protocol.UINode) error {
	for _, n := range nodes {
		if n.Kind == protocol.UINodeButton && !ValidActionID(n.ActionID) {
			return invalidActionIDError(n.ActionID)
		}
		if err := validateViewActionIDs(n.Children); err != nil {
			return err
		}
	}
	return nil
}

// SlashName renders the public invocation name of one action,
// "/<plugin>:<action>".
func SlashName(pluginID, actionID string) string {
	return "/" + pluginID + ":" + actionID
}

// ParseSlashName splits a public invocation name back into plugin and action
// IDs. ok is false when the name is not a well-formed "/<plugin>:<action>".
func ParseSlashName(name string) (pluginID, actionID string, ok bool) {
	rest, found := strings.CutPrefix(strings.TrimSpace(name), "/")
	if !found {
		return "", "", false
	}
	plugin, action, found := strings.Cut(rest, ":")
	if !found || strings.TrimSpace(plugin) == "" || !ValidActionID(action) {
		return "", "", false
	}
	return plugin, action, true
}

// Confirmation option labels. They are display strings; the boolean answer
// maps back from the picked label.
const (
	confirmYes = "Yes"
	confirmNo  = "No"
)

// AskRequestFunc adapts the host's origin-aware Ask channel (control.Controller.AskFrom)
// to the hub's RequestFunc, setting AskOrigin kind "extension" and the plugin ID as Source.
func AskRequestFunc(ask func(ctx context.Context, origin *event.AskOrigin, questions []event.AskQuestion) ([]event.AskAnswer, error)) RequestFunc {
	return func(ctx context.Context, req HubRequest) (map[string]any, bool, error) {
		if ask == nil {
			return nil, false, &protocol.ProtocolError{
				Reason:  protocol.ErrUnknownMethod,
				Message: "extension UI is not available on this host",
			}
		}
		fields := req.Fields
		if len(fields) == 0 {
			// A field-less request (the common confirm shape) asks one
			// question of the request kind's matching field kind.
			fields = []protocol.UIFormField{{
				Key:   "value",
				Label: req.Message,
				Kind:  protocol.UIFieldKind(req.Kind),
			}}
		}
		questions := make([]event.AskQuestion, 0, len(fields))
		for _, field := range fields {
			question := event.AskQuestion{ID: field.Key, Header: field.Label, Prompt: field.Label}
			if question.Prompt == "" {
				question.Prompt = req.Message
			}
			if question.Header == "" {
				question.Header = req.Title
			}
			switch field.Kind {
			case protocol.UIFieldConfirm:
				question.Options = []event.AskOption{{Label: confirmYes}, {Label: confirmNo}}
			case protocol.UIFieldSelect:
				question.Options = askOptions(field.Options)
			case protocol.UIFieldMultiselect:
				question.Options = askOptions(field.Options)
				question.Multi = true
			default:
				// input (and anything unrecognised) is a free-text question.
			}
			questions = append(questions, question)
		}
		var origin *event.AskOrigin
		if req.PluginID != "" {
			msg := req.Message
			if msg == "" {
				msg = req.Title
			}
			origin = &event.AskOrigin{Kind: event.AskOriginExtension, Source: req.PluginID, Message: msg}
		}
		answers, err := ask(ctx, origin, questions)
		if err != nil {
			return nil, false, err
		}
		byID := make(map[string]event.AskAnswer, len(answers))
		for _, answer := range answers {
			byID[answer.QuestionID] = answer
		}
		values := map[string]any{}
		selections := 0
		for _, field := range fields {
			answer, ok := byID[field.Key]
			if !ok || len(answer.Selected) == 0 {
				continue
			}
			selections += len(answer.Selected)
			switch field.Kind {
			case protocol.UIFieldConfirm:
				values[field.Key] = strings.EqualFold(answer.Selected[0], confirmYes)
			case protocol.UIFieldMultiselect:
				values[field.Key] = append([]string(nil), answer.Selected...)
			default:
				values[field.Key] = answer.Selected[0]
			}
		}
		if selections == 0 {
			return nil, true, nil
		}
		return values, false, nil
	}
}

func askOptions(options []string) []event.AskOption {
	out := make([]event.AskOption, len(options))
	for i, option := range options {
		out[i] = event.AskOption{Label: option}
	}
	return out
}

// redactViewNodes walks a published tree, redacting every string a frontend
// will show. The walk is bounded by the protocol's own depth and node limits,
// which the strict decoder has already enforced by the time a payload arrives.
func redactViewNodes(in []protocol.UINode) []event.ExtensionViewNode {
	if len(in) == 0 {
		return nil
	}
	out := make([]event.ExtensionViewNode, 0, len(in))
	for _, node := range in {
		out = append(out, event.ExtensionViewNode{
			Kind:     string(node.Kind),
			Value:    secrets.RedactCredentials(node.Value),
			Key:      secrets.RedactCredentials(node.Key),
			Label:    secrets.RedactCredentials(node.Label),
			Tone:     string(node.Tone),
			Progress: node.Progress,
			ActionID: node.ActionID,
			Children: redactViewNodes(node.Children),
		})
	}
	return out
}

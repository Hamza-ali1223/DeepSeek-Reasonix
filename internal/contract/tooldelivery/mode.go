// Package tooldelivery defines the session-locked tool delivery mode
// controlling how tool schemas are presented to the model on Turn 1.
package tooldelivery

import "strings"

// Mode selects how tool schemas are delivered to the provider.
// It is independent of AgentPreset (workflow role) and locked after Turn 1
// to preserve prompt-prefix cache stability.
type Mode string

const (
	// Minimal is the default on-demand surface: core tools upfront,
	// extended built-ins and MCP tools discovered via use_capability.
	Minimal Mode = "minimal"
	// Full delivers enabled built-ins and pre-allowed, boot-cached MCP
	// servers upfront on Turn 1 while keeping use_capability for uncached
	// or gated extensions.
	Full Mode = "full"
)

// Normalize maps empty or unknown inputs onto Minimal, and recognizes
// canonical mode names case-insensitively.
func Normalize(raw string) Mode {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case string(Full):
		return Full
	default:
		return Minimal
	}
}

// IsValid reports whether raw is an exact canonical delivery mode name.
func IsValid(raw string) bool {
	switch Mode(strings.ToLower(strings.TrimSpace(raw))) {
	case Minimal, Full:
		return true
	default:
		return false
	}
}

// All returns the canonical delivery modes in stable menu order.
func All() []Mode {
	return []Mode{Minimal, Full}
}

// String returns the canonical identifier.
func (m Mode) String() string {
	return string(Normalize(string(m)))
}

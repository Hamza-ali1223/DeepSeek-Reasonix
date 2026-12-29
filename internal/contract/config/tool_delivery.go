package config

import (
	"fmt"
	"strings"

	"reasonix/internal/contract/tooldelivery"
)

// ToolDelivery returns the configured default tool delivery mode.
// Empty or unknown values normalize to tooldelivery.Minimal.
func (c *Config) ToolDelivery() tooldelivery.Mode {
	if c == nil {
		return tooldelivery.Minimal
	}
	return tooldelivery.Normalize(c.Tools.Delivery)
}

// SetToolDelivery validates and stores the configured default tool delivery mode.
// Empty clears the explicit override (reverting to minimal).
func (c *Config) SetToolDelivery(raw string) error {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		c.Tools.Delivery = ""
		return nil
	}
	if !tooldelivery.IsValid(trimmed) {
		return fmt.Errorf("tools.delivery %q: want %q or %q", raw, tooldelivery.Minimal, tooldelivery.Full)
	}
	c.Tools.Delivery = tooldelivery.Normalize(trimmed).String()
	return nil
}

package control

import (
	"errors"
	"log/slog"
	"sync"

	"reasonix/internal/contract/tooldelivery"
	"reasonix/internal/state/sessionstore"
)

var (
	// ErrToolDeliveryLocked is returned when a caller tries to change tool
	// delivery mode after Turn 1 has started (or while a turn is active).
	ErrToolDeliveryLocked = errors.New("tool delivery mode is locked after the first turn")
	// ErrInvalidToolDelivery is returned for an unrecognized tool delivery mode.
	ErrInvalidToolDelivery = errors.New("unknown tool delivery mode")
)

// ToolDeliveryEstimate reports Turn-1 setup tokens (System + Tools) and visible
// tool count for a single delivery mode.
type ToolDeliveryEstimate struct {
	TotalTokens int `json:"totalTokens"`
	ToolTokens  int `json:"toolTokens"`
	ToolCount   int `json:"toolCount"`
}

// ToolDeliveryEstimates carries Turn-1 setup token estimates for both modes.
type ToolDeliveryEstimates struct {
	Minimal ToolDeliveryEstimate `json:"minimal"`
	Full    ToolDeliveryEstimate `json:"full"`
}

// ToolDeliveryOptions wires boot-constructed surface switching and token
// estimation into Controller without coupling control to boot.
type ToolDeliveryOptions struct {
	Initial  tooldelivery.Mode
	Apply    func(tooldelivery.Mode)
	Estimate func(tooldelivery.Mode) ToolDeliveryEstimate
	Locked   func() bool
}

type toolDeliveryState struct {
	mu          sync.RWMutex
	mode        tooldelivery.Mode
	apply       func(tooldelivery.Mode)
	estimate    func(tooldelivery.Mode) ToolDeliveryEstimate
	extraLocked func() bool
}

func newToolDeliveryState(opts ToolDeliveryOptions) *toolDeliveryState {
	return &toolDeliveryState{
		mode:        tooldelivery.Normalize(string(opts.Initial)),
		apply:       opts.Apply,
		estimate:    opts.Estimate,
		extraLocked: opts.Locked,
	}
}

// ToolDelivery returns the active session's tool delivery mode ("minimal" or "full").
func (c *Controller) ToolDelivery() string {
	if c == nil || c.toolDelivery == nil {
		return tooldelivery.Minimal.String()
	}
	c.toolDelivery.mu.RLock()
	mode := c.toolDelivery.mode
	c.toolDelivery.mu.RUnlock()
	return mode.String()
}

// ToolDeliveryLocked reports whether tool delivery mode can no longer be changed
// for the current conversation (Turn 1 started, turn active/pending, or surface
// pinned by an AgentComposition).
func (c *Controller) ToolDeliveryLocked() bool {
	if c == nil {
		return true
	}
	if CompositionStarted(c) || c.Running() || c.PendingPrompt() {
		return true
	}
	if c.toolDelivery != nil && c.toolDelivery.extraLocked != nil && c.toolDelivery.extraLocked() {
		return true
	}
	return false
}

// toolDeliveryLockedUnderMu reports whether tool delivery is locked while
// holding c.mu. It checks c.turn and c.gate directly instead of calling Turn()
// or Running() to avoid re-entering c.mu.
func (c *Controller) toolDeliveryLockedUnderMu() bool {
	if c.gate.running || c.gate.rotating || c.gate.finishing || c.gate.bindingPending || c.turn != 0 {
		return true
	}
	if summary := c.CompositionSummary(); summary != nil && summary.Started {
		return true
	}
	for _, msg := range c.History() {
		if sessionstore.ClassifyTurn(msg, 0).StartsTurn {
			return true
		}
	}
	if c.PendingPrompt() {
		return true
	}
	if c.toolDelivery != nil && c.toolDelivery.extraLocked != nil && c.toolDelivery.extraLocked() {
		return true
	}
	return false
}

// SetToolDelivery switches the pre-chat tool delivery mode. It rejects invalid
// modes with ErrInvalidToolDelivery and post-Turn-1 calls with ErrToolDeliveryLocked.
// Serializes against turn admission via c.mu and holds toolDelivery.mu across
// apply so mode and registry visibility stay in lockstep.
func (c *Controller) SetToolDelivery(raw string) error {
	if !tooldelivery.IsValid(raw) {
		return ErrInvalidToolDelivery
	}
	if c == nil {
		return ErrToolDeliveryLocked
	}
	mode := tooldelivery.Normalize(raw)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.toolDeliveryLockedUnderMu() {
		return ErrToolDeliveryLocked
	}
	if c.toolDelivery == nil {
		c.toolDelivery = newToolDeliveryState(ToolDeliveryOptions{Initial: mode})
		return nil
	}
	c.toolDelivery.mu.Lock()
	defer c.toolDelivery.mu.Unlock()
	c.toolDelivery.mode = mode
	if c.toolDelivery.apply != nil {
		c.toolDelivery.apply(mode)
	}
	return nil
}

// RestoreToolDelivery sets and applies a persisted session's delivery mode
// during resume without checking the Turn-1 lock. Empty/unknown values normalize
// to minimal.
func (c *Controller) RestoreToolDelivery(raw string) {
	c.applyToolDelivery(tooldelivery.Normalize(raw))
}

// openToolDelivery puts the controller on the mode recorded for the session at
// path. Callers hold snapshotMu from binding path until this returns, so no save
// can record the outgoing session's mode there.
func (c *Controller) openToolDelivery(path string) {
	mode, err := sessionstore.LoadSessionToolDelivery(path)
	if err != nil {
		slog.Warn("controller: tool delivery unreadable; running on minimal without recording it", "path", path, "err", err)
		c.applyToolDelivery("")
		return
	}
	c.RestoreToolDelivery(mode)
}

// applyToolDelivery accepts the empty mode for "unknown": it runs as minimal,
// and recordedToolDelivery keeps it out of the session's metadata.
func (c *Controller) applyToolDelivery(mode tooldelivery.Mode) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.toolDelivery == nil {
		c.toolDelivery = newToolDeliveryState(ToolDeliveryOptions{})
	}
	c.toolDelivery.mu.Lock()
	defer c.toolDelivery.mu.Unlock()
	c.toolDelivery.mode = mode
	if c.toolDelivery.apply != nil {
		c.toolDelivery.apply(tooldelivery.Normalize(string(mode)))
	}
}

// recordedToolDelivery is the mode a save may write, empty when it is unknown.
func (c *Controller) recordedToolDelivery() string {
	if c == nil || c.toolDelivery == nil {
		return ""
	}
	c.toolDelivery.mu.RLock()
	defer c.toolDelivery.mu.RUnlock()
	return string(c.toolDelivery.mode)
}

// ToolDeliveryEstimates returns Turn-1 System + Tools token estimates for both modes.
func (c *Controller) ToolDeliveryEstimates() ToolDeliveryEstimates {
	if c == nil || c.toolDelivery == nil {
		return ToolDeliveryEstimates{}
	}
	c.toolDelivery.mu.RLock()
	est := c.toolDelivery.estimate
	c.toolDelivery.mu.RUnlock()
	if est == nil {
		return ToolDeliveryEstimates{}
	}
	return ToolDeliveryEstimates{
		Minimal: est(tooldelivery.Minimal),
		Full:    est(tooldelivery.Full),
	}
}

package acp

import (
	"context"
	"errors"
	"fmt"

	"reasonix/internal/contract/tooldelivery"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

func formatACPDeliveryDesc(base string, est control.ToolDeliveryEstimate) string {
	if est.TotalTokens <= 0 {
		return base
	}
	return fmt.Sprintf("%s (~%d Turn-1 System+Tools tokens, %d tools)", base, est.TotalTokens, est.ToolCount)
}

func withToolDeliveryConfig(state SessionConfigState, ctrl acpController) SessionConfigState {
	if ctrl == nil {
		return state
	}
	current := tooldelivery.Normalize(ctrl.ToolDelivery()).String()
	locked := ctrl.ToolDeliveryLocked()
	est := ctrl.ToolDeliveryEstimates()
	options := []SessionConfigSelectOption{
		{Value: string(tooldelivery.Minimal), Name: "Minimal", Description: formatACPDeliveryDesc("Core tools upfront; load extended tools on demand via use_capability.", est.Minimal)},
		{Value: string(tooldelivery.Full), Name: "Full", Description: formatACPDeliveryDesc("All enabled built-ins and always-loaded MCP tools upfront on Turn 1; on-demand MCPs stay deferred.", est.Full)},
	}
	description := "Choose tool schema delivery before Turn 1. Locked after the first turn to preserve prefix cache."
	if locked {
		label := "Minimal"
		if current == string(tooldelivery.Full) {
			label = "Full"
		}
		options = []SessionConfigSelectOption{{Value: current, Name: label}}
		description = "Locked for this conversation to preserve prompt prefix cache. Start a new session to change."
	}
	state.ConfigOptions = append(state.ConfigOptions, SessionConfigOption{
		ID:           "tool_delivery",
		Category:     "tool_delivery",
		Name:         "Tool delivery",
		Description:  description,
		Type:         "select",
		CurrentValue: current,
		Options:      options,
	})
	return state
}

func (s *service) switchSessionToolDelivery(ctx context.Context, sess *acpSession, mode string) (SessionConfigState, error) {
	if !sess.stateChangeMu.TryLock() {
		return SessionConfigState{}, sessionConfigActiveWorkError("session is busy; retry when idle")
	}
	defer sess.stateChangeMu.Unlock()
	sess.mu.Lock()
	if sess.deleted {
		sess.mu.Unlock()
		return SessionConfigState{}, &RPCError{Code: ErrInvalidRequest, Message: "session/set_config_option: session is deleted"}
	}
	ctrl := sess.ctrl
	sess.mu.Unlock()
	if ctrl == nil {
		return SessionConfigState{}, &RPCError{Code: ErrInternal, Message: "session/set_config_option: missing controller"}
	}
	if err := ctrl.SetToolDelivery(mode); err != nil {
		if errors.Is(err, control.ErrToolDeliveryLocked) {
			return SessionConfigState{}, &RPCError{Code: ErrInvalidRequest, Message: "session/set_config_option: " + err.Error()}
		}
		return SessionConfigState{}, &RPCError{Code: ErrInvalidParams, Message: "session/set_config_option: " + err.Error()}
	}
	sess.saveMetaIfPresent()
	cfgState, err := s.configStateForSession(ctx, sess)
	if err != nil {
		return SessionConfigState{}, &RPCError{Code: ErrInternal, Message: "session/set_config_option: " + err.Error()}
	}
	sess.sink.send(configOptionUpdate{SessionUpdate: "config_option_update", ConfigOptions: cfgState.ConfigOptions})
	return cfgState, nil
}

func restoreACPToolDelivery(ctrl acpController, path string) {
	if ctrl == nil {
		return
	}
	mode := ""
	if meta, ok, err := sessionstore.LoadBranchMeta(path); err == nil && ok {
		mode = meta.ToolDelivery
	}
	ctrl.RestoreToolDelivery(mode)
}

func (s *acpSession) swapToolDeliveryLocked(locked bool) (old bool) {
	s.mu.Lock()
	old = s.posture.deliveryLocked
	s.posture.deliveryLocked = locked
	s.mu.Unlock()
	return old
}

func (s *service) checkToolDeliveryDriftLocked(sess *acpSession) bool {
	ctrl := sess.currentCtrl()
	if ctrl == nil {
		return false
	}
	locked := ctrl.ToolDeliveryLocked()
	return sess.swapToolDeliveryLocked(locked) != locked
}

package acp

import (
	"context"
	"path/filepath"
	"sync/atomic"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

type toolDeliveryTestFactory struct {
	*configurableFactory
	locked func() bool
}

func (f *toolDeliveryTestFactory) NewSession(_ context.Context, _ SessionParams) (*control.Controller, error) {
	return control.New(control.Options{
		ToolDelivery: control.ToolDeliveryOptions{Locked: f.locked},
	}), nil
}

func TestACPToolDeliverySwitchRebuildDriftAndRestore(t *testing.T) {
	var turn1Started atomic.Bool
	notifier := &fakeNotifier{}
	factory := &toolDeliveryTestFactory{
		configurableFactory: &configurableFactory{},
		locked:              turn1Started.Load,
	}
	sink := newUpdateSink(notifier, "sess-delivery")
	ctrl := control.New(control.Options{
		ToolDelivery: control.ToolDeliveryOptions{Locked: turn1Started.Load},
	})
	sess := &acpSession{
		id:             "sess-delivery",
		ctrl:           ctrl,
		sink:           sink,
		cwd:            testenv.TempDir(t),
		model:          "fast",
		runtimeProfile: "balanced",
		posture:        approvalPosture{mode: control.ToolApprovalAsk},
		modeID:         sessionModeNormal,
	}
	svc := &service{factory: factory, sessions: map[string]*acpSession{sess.id: sess}}

	// Switch to full before Turn 1.
	cfgState, err := svc.switchSessionToolDelivery(context.Background(), sess, "full")
	if err != nil {
		t.Fatalf("switchSessionToolDelivery(full): %v", err)
	}
	if sess.currentCtrl().ToolDelivery() != "full" {
		t.Fatalf("ToolDelivery = %q, want full", sess.currentCtrl().ToolDelivery())
	}
	if len(cfgState.ConfigOptions) == 0 {
		t.Fatal("expected config options after tool delivery switch")
	}

	// Rebuild controller (e.g. model/effort switch) must preserve full.
	if err := svc.rebuildSession(context.Background(), sess, SessionConfigState{
		Model:          "pro",
		RuntimeProfile: "balanced",
	}, []sessionConfigDelta{{axis: "model", model: "pro"}}); err != nil {
		t.Fatalf("rebuildSession: %v", err)
	}
	if got := sess.currentCtrl().ToolDelivery(); got != "full" {
		t.Fatalf("ToolDelivery after rebuild = %q, want full", got)
	}

	// Simulate Turn 1 locking tool delivery and verify emitToolApprovalDrift sends config_option_update.
	turn1Started.Store(true)
	notifier.mu.Lock()
	beforeNotifs := len(notifier.notifs)
	notifier.mu.Unlock()
	svc.emitToolApprovalDrift(context.Background(), sess)
	notifier.mu.Lock()
	afterFirst := len(notifier.notifs)
	notifier.mu.Unlock()
	if afterFirst <= beforeNotifs {
		t.Fatal("expected config_option_update notification when Turn 1 locks tool_delivery")
	}
	// Calling again when already locked is a no-op.
	svc.emitToolApprovalDrift(context.Background(), sess)
	notifier.mu.Lock()
	afterSecond := len(notifier.notifs)
	notifier.mu.Unlock()
	if afterSecond != afterFirst {
		t.Fatal("expected no duplicate config_option_update when lock state did not change")
	}

	// restoreACPToolDelivery loads persisted BranchMeta.ToolDelivery.
	sessionPath := filepath.Join(testenv.TempDir(t), "sess.jsonl")
	if err := sessionstore.SetBranchToolDelivery(sessionPath, "full"); err != nil {
		t.Fatalf("SetBranchToolDelivery: %v", err)
	}
	fresh := control.New(control.Options{})
	restoreACPToolDelivery(fresh, sessionPath)
	if got := fresh.ToolDelivery(); got != "full" {
		t.Fatalf("restoreACPToolDelivery = %q, want full", got)
	}
}

package boot

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/ext/extension/protocol"
	"reasonix/internal/ext/extension/sidecar"
	"reasonix/internal/ext/modhost"
	"reasonix/internal/session/control"
)

func modReplacementOptions(workspace string, serving *BuildResult) Options {
	opts := Options{Model: serving.Controller.ModelRef(), Sink: event.Discard, WorkspaceRoot: workspace, SessionDir: serving.Controller.SessionDir()}
	opts.RuntimeReload = RuntimeReload{
		ForceFullRebuild: true, Extensions: serving.Extensions, Owner: serving.Owner,
		Graph: serving.Plan.Graph, Generation: serving.Snapshot.Generation(),
		PreviousSnapshot: serving.Snapshot, PreviousDispatcher: serving.Dispatcher,
		PreviousPlan: serving.Plan, ReuseAssembly: serving.Assembly,
	}
	return opts
}

func liveModClient(t *testing.T, res *BuildResult) *sidecar.Client {
	t.Helper()
	if res.Extensions == nil {
		t.Fatal("the build has no extension manager")
	}
	client := res.Extensions.Client("modtest")
	if client == nil || client.Exited() {
		t.Fatal("the build has no live mod client")
	}
	return client
}

func oneModState(t *testing.T) modhost.Status {
	t.Helper()
	status := modhost.Default.Snapshot()
	if len(status) != 1 {
		t.Fatalf("mod status = %+v, want exactly one", status)
	}
	return status[0]
}

func TestEffectModRebuildKeepsOneOwnedProcess(t *testing.T) {
	_, workspace, prov := installMod(t, denyingMod)
	setModsSwitch(t, true)
	prov.command = "echo FORBIDDEN-adopted"
	serving, err := BuildRuntime(t.Context(), Options{Sink: event.Discard, SessionDir: testenv.TempDir(t)})
	if err != nil {
		t.Fatal(err)
	}
	defer serving.Controller.Close()
	client := liveModClient(t, serving)

	replacement, err := BuildRuntime(t.Context(), modReplacementOptions(workspace, serving))
	if err != nil {
		t.Fatal(err)
	}
	defer replacement.Controller.Close()
	if liveModClient(t, replacement) != client || len(replacement.Extensions.Clients()) != 1 {
		t.Fatal("a model rebuild replaced or duplicated the unchanged mod")
	}

	// Match the frontend swap order: adopt first, then close the old owner.
	serving.Controller.Close()
	if client.Exited() {
		t.Fatal("closing the previous controller retired the adopted mod")
	}
	resetProvider(prov)
	replacement.Controller.SetToolApprovalMode(control.ToolApprovalYolo)
	if err := replacement.Controller.NewSession(); err != nil {
		t.Fatal(err)
	}
	if err := replacement.Controller.RunTurn(t.Context(), "run it"); err != nil {
		t.Fatal(err)
	}
	if results := prov.toolResults(); len(results) == 0 || !strings.Contains(results[len(results)-1], "mod says: that command is not allowed here") {
		t.Fatalf("the adopted mod did not answer: %+v", results)
	}
	if got := oneModState(t); got.State != modhost.StateRunning {
		t.Fatalf("adopted status = %+v, want running", got)
	}
	replacement.Controller.Close()
	waitForCond(t, "adopted mod exit after the final owner closes", 10*time.Second, client.Exited)
}

func TestEffectFailedRebuildReturnsModOwnershipToTheServingRuntime(t *testing.T) {
	_, workspace, _ := installMod(t, denyingMod)
	setModsSwitch(t, true)
	serving, err := BuildRuntime(t.Context(), Options{Sink: event.Discard, SessionDir: testenv.TempDir(t)})
	if err != nil {
		t.Fatal(err)
	}
	defer serving.Controller.Close()
	client := liveModClient(t, serving)

	opts := modReplacementOptions(workspace, serving)
	opts.Model = "missing-model"
	_, err = BuildRuntime(t.Context(), opts)
	if !errors.Is(err, ErrUnknownModel) {
		t.Fatalf("failed rebuild = %v, want ErrUnknownModel", err)
	}
	if liveModClient(t, serving) != client {
		t.Fatal("failed replacement changed the serving mod")
	}
	result, err := client.Intercept(context.Background(), protocol.EventSessionStart, json.RawMessage(`{}`), 5*time.Second)
	if err != nil || result.Decision != protocol.DecisionContinue {
		t.Fatalf("mod after failed rebuild = %+v, %v, want intact", result, err)
	}
	if got := oneModState(t); got.State != modhost.StateRunning {
		t.Fatalf("status after rollback = %+v, want the live mod", got)
	}
}

func TestEffectHookBudgetChangeReloadsTheMod(t *testing.T) {
	_, workspace, _ := installMod(t, denyingMod)
	setModsSwitch(t, true)
	serving, err := BuildRuntime(t.Context(), Options{Sink: event.Discard, SessionDir: testenv.TempDir(t)})
	if err != nil {
		t.Fatal(err)
	}
	defer serving.Controller.Close()
	client := liveModClient(t, serving)
	budget := 20000
	if _, err := serving.Controller.SaveModsSettings(control.ModsPatch{HookBudgetMS: &budget}); err != nil {
		t.Fatal(err)
	}
	replacement, err := Rebuild(t.Context(), serving.Controller, modReplacementOptions(workspace, serving))
	if err != nil {
		t.Fatal(err)
	}
	defer replacement.Controller.Close()
	fresh := liveModClient(t, replacement)
	if fresh == client {
		t.Fatal("a new hook budget kept the old process and its old limit")
	}
	waitForCond(t, "old-budget mod to stop after the replacement commits", 10*time.Second, client.Exited)
}

func TestEffectModDisableAndReenableRetireOneGenerationAtATime(t *testing.T) {
	_, workspace, _ := installMod(t, denyingMod)
	setModsSwitch(t, true)
	serving, err := BuildRuntime(t.Context(), Options{Sink: event.Discard, SessionDir: testenv.TempDir(t)})
	if err != nil {
		t.Fatal(err)
	}
	defer serving.Controller.Close()
	client := liveModClient(t, serving)
	off := false
	if _, err := serving.Controller.SaveModsSettings(control.ModsPatch{Enabled: &off}); err != nil {
		t.Fatal(err)
	}

	replacement, err := Rebuild(t.Context(), serving.Controller, modReplacementOptions(workspace, serving))
	if err != nil {
		t.Fatal(err)
	}
	defer replacement.Controller.Close()
	waitForCond(t, "mod exit after a disabled rebuild", 10*time.Second, client.Exited)
	if got := oneModState(t); got.State != modhost.StateInactive || got.Code != modhost.CodeSwitchOff {
		t.Fatalf("disabled status = %+v", got)
	}
	serving.Controller.Close()

	on := true
	if _, err := replacement.Controller.SaveModsSettings(control.ModsPatch{Enabled: &on}); err != nil {
		t.Fatal(err)
	}
	enabled, err := Rebuild(t.Context(), replacement.Controller, modReplacementOptions(workspace, replacement))
	if err != nil {
		t.Fatal(err)
	}
	defer enabled.Controller.Close()
	fresh := liveModClient(t, enabled)
	if fresh == client || len(enabled.Extensions.Clients()) != 1 {
		t.Fatal("re-enabling duplicated or reused the retired process")
	}
	replacement.Controller.Close()
	if fresh.Exited() {
		t.Fatal("the re-enabled mod died with the disabled controller")
	}
	enabled.Controller.Close()
	waitForCond(t, "fresh mod exit after the final owner closes", 10*time.Second, fresh.Exited)
}

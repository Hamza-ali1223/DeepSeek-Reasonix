package boot

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/contract/event"
	"reasonix/internal/ext/extension/sidecar"
	"reasonix/internal/ext/modhost"
)

func TestEffectTurnDoneNamesUnobservedModEffectsOnlyWhileTheModIsLive(t *testing.T) {
	_, _, _ = installMod(t, contextMod)
	for _, enabled := range []bool{false, true} {
		setModsSwitch(t, enabled)
		done := make(chan event.Event, 1)
		res, err := BuildRuntime(t.Context(), Options{
			SessionDir: testenv.TempDir(t),
			Sink: event.FuncSink(func(e event.Event) {
				if e.Kind == event.TurnDone {
					done <- e
				}
			}),
		})
		if err != nil {
			t.Fatal(err)
		}
		if got := res.Dispatcher.HasMod(); got != enabled {
			t.Fatalf("mods enabled = %t: live mod = %t, want %t", enabled, got, enabled)
		}
		if err := res.Controller.NewSession(); err != nil {
			t.Fatal(err)
		}
		res.Controller.Submit("run it")
		var result event.Event
		select {
		case result = <-done:
		case <-time.After(30 * time.Second):
			res.Controller.Close()
			t.Fatalf("mods enabled = %t: no TurnDone delivered", enabled)
		}
		res.Controller.Close()
		if result.Err != nil {
			t.Fatalf("mods enabled = %t: TurnDone: %v", enabled, result.Err)
		}
		modGaps := 0
		if result.Receipt != nil {
			for _, gap := range result.Receipt.Gaps {
				if gap.Kind == "mod_effects_unobserved" {
					modGaps++
				}
			}
		}
		if want := map[bool]int{false: 0, true: 1}[enabled]; modGaps != want {
			t.Fatalf("mods enabled = %t: receipt = %+v, want %d mod gaps", enabled, result.Receipt, want)
		}
	}
}

func TestEffectAHungModLosesItsWholeProcessTree(t *testing.T) {
	registry := modhost.Default
	modhost.Default = modhost.NewRegistry()
	t.Cleanup(func() { modhost.Default = registry })
	home, _, _ := installMod(t, `
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
export function register(on) {
  on('prompt.submit', async () => {
    writeFileSync(process.env.REASONIX_MOD_PID_FILE, String(process.pid));
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: process.platform === 'win32', stdio: 'ignore' });
    child.unref();
    writeFileSync(process.env.REASONIX_MOD_CHILD_PID_FILE, String(child.pid));
    while (!existsSync(process.env.REASONIX_MOD_HANG_FILE)) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (existsSync(process.env.REASONIX_MOD_HANG_FILE)) {
      while (true) {}
    }
  });
}`)
	pidDir := filepath.Join(home, "mod-processes")
	cfg := config.LoadForEdit(config.UserConfigPath())
	cfg.Mods.Enabled, cfg.Mods.HookBudgetMS = true, 500
	if err := cfg.SaveTo(config.UserConfigPath()); err != nil {
		t.Fatal(err)
	}
	for name, filename := range map[string]string{
		"REASONIX_MOD_PID_FILE":       "mod.pid",
		"REASONIX_MOD_CHILD_PID_FILE": "child.pid",
		"REASONIX_MOD_HANG_FILE":      "hang",
	} {
		t.Setenv(name, filepath.Join(pidDir, filename))
		if name != "REASONIX_MOD_HANG_FILE" {
			writeFile(t, pidDir, filename, "")
		}
	}
	done := make(chan event.Event, 1)
	res, err := BuildRuntime(t.Context(), Options{SessionDir: testenv.TempDir(t), Sink: event.FuncSink(func(e event.Event) {
		if e.Kind == event.TurnDone {
			done <- e
		}
	})})
	if err != nil {
		t.Fatal(err)
	}
	defer res.Controller.Close()
	if err := res.Controller.NewSession(); err != nil {
		t.Fatal(err)
	}
	res.Controller.Submit("run it")
	pids := make(map[string]int, 2)
	for _, name := range []string{"mod.pid", "child.pid"} {
		waitFor(t, name+" file", func() bool {
			pid, readErr := readInt(filepath.Join(pidDir, name))
			if readErr == nil && pid > 0 && pidAlive(pid) {
				pids[name] = pid
				return true
			}
			return false
		})
	}
	defer func() {
		for _, pid := range pids {
			if process, findErr := os.FindProcess(pid); findErr == nil && pidAlive(pid) {
				_ = process.Kill()
				_ = process.Release()
			}
		}
	}()
	var mod *sidecar.Client
	if res.Extensions != nil {
		mod = res.Extensions.Client("modtest")
	}
	if mod == nil || mod.Exited() {
		t.Fatal("the build has no live mod client")
	}
	writeFile(t, pidDir, "hang", "1")
	var result event.Event
	select {
	case result = <-done:
	case <-time.After(45 * time.Second):
		t.Fatal("the hung mod held the turn for 45 seconds")
	}
	if result.Err != nil {
		t.Fatalf("TurnDone: %v", result.Err)
	}
	if !mod.Exited() {
		t.Fatal("the timed-out sidecar was not reaped before TurnDone")
	}
	waitFor(t, "hung mod and descendant to die", func() bool {
		return !pidAlive(pids["mod.pid"]) && !pidAlive(pids["child.pid"])
	})
	select {
	case <-mod.Disconnected():
	case <-time.After(5 * time.Second):
		t.Fatal("the timeout crash was not reported")
	}
	if st := modhost.Default.Snapshot(); len(st) == 0 || st[0].Restarts == 0 {
		t.Fatalf("the process death was not counted: %+v", st)
	}
}

func readInt(path string) (int, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return 0, err
	}
	return strconv.Atoi(strings.TrimSpace(string(raw)))
}

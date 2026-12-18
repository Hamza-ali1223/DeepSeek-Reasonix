package modhost

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"reasonix/internal/ext/hook"
	"reasonix/internal/ext/modpreview"
	"reasonix/internal/ext/pluginpkg"
)

// Intercepts are the host points the script subscribes to, in the form the
// manifest declares them.
var Intercepts = []string{"tool.before", "permission.decision", "input.receive", "session.start", "session.end", "agent.before_start"}

// Served are the Claude events this host raises; the rest are named as unserved.
var Served = map[string]bool{"tool.call": true, "tool.check": true, "prompt.submit": true, "session.start": true, "session.end": true, "turn.start": true, "ui.render": true, "ui.press": true, "command.run": true}

// ServedAPI are the $.namespace.method members host.mjs implements.
var ServedAPI = map[string]bool{
	"plugin.name": true, "plugin.root": true,
	"state.get": true, "state.set": true,
	"store.get": true, "store.set": true, "store.delete": true, "store.keys": true,
	"clock.now": true, "clock.sleep": true, "clock.after": true, "clock.every": true,
	"fs.read": true, "fs.write": true, "fs.list": true, "fs.exists": true, "fs.stat": true, "fs.ancestors": true,
	"process.run": true,
	"http.fetch":  true,
	"env.get":     true,
	"session.id":  true, "session.cwd": true, "session.root": true, "session.model": true, "session.turns": true, "session.messages": true, "session.usage": true,
	"tool.register": true, "tool.call": true, "tool.list": true,
	"command.register": true, "command.run": true, "command.list": true,
	"ui.resolve": true, "ui.invalidate": true, "ui.toast": true, "ui.notice": true, "ui.status": true, "ui.log": true, "ui.ask": true, "ui.open": true, "ui.close": true, "ui.panes": true,
	"prompt.submit": true,
}

func inspectModule(m Module) (events, unserved, unsupportedAPI []string) {
	p, err := Preview(m)
	if err != nil || !p.Listed {
		return nil, nil, nil
	}
	for _, e := range p.Events {
		if !e.Dynamic && !slices.Contains(events, e.Name) {
			events = append(events, e.Name)
		}
	}
	unserved = append(unserved, p.Unserved...)
	for _, c := range p.API {
		if c.Dynamic || c.Namespace == "" || c.Method == "" {
			continue
		}
		if !ServedAPI[c.Namespace+"."+c.Method] {
			name := "$." + c.Namespace + "." + c.Method
			if !slices.Contains(unsupportedAPI, name) {
				unsupportedAPI = append(unsupportedAPI, name)
			}
		}
	}
	return events, unserved, unsupportedAPI
}

// Settings are the user's switches for mods.
type Settings struct {
	Enabled bool
	// Withheld: the user file says on but the switch is not available yet, so nothing runs.
	Withheld bool
	// HookBudgetMS bounds one hook's own running time; zero uses the reference's 10 s.
	HookBudgetMS int
}

// Deps is what turning installed mods into runtimes needs from the host.
type Deps struct {
	Settings  Settings
	Resolver  Resolver
	StateRoot string
	Registry  *Registry
}

// Packages returns the sidecar packages for the installed mods and records what
// became of each mod. With the switch off, or no runtime, nothing is returned
// and the registry says why.
func Packages(ctx context.Context, d Deps, installed []pluginpkg.InstalledPackage) ([]pluginpkg.InstalledPackage, []string) {
	reg := d.Registry
	if reg == nil {
		reg = Default
	}
	mods, bad := Discover(installed)
	var warnings []string
	for name, err := range bad {
		reg.Set(Status{Plugin: name, State: StateInactive, Code: CodeBadModule, Detail: err.Error()})
	}
	if len(mods) == 0 {
		return nil, nil
	}
	if !d.Settings.Enabled {
		code := CodeSwitchOff
		if d.Settings.Withheld {
			code = CodeWithheld
		}
		for _, m := range mods {
			events, unserved, unsupportedAPI := inspectModule(m)
			reg.Set(Status{Plugin: m.Plugin, State: StateInactive, Code: code, Events: events, Unserved: unserved, UnsupportedAPI: unsupportedAPI})
		}
		return nil, nil
	}
	rt, err := d.Resolver.Resolve(ctx)
	if err != nil {
		code := CodeRuntimeMissing
		if errors.Is(err, ErrRuntimeUnsupported) {
			code = CodeRuntimeUnsupport
		}
		for _, m := range mods {
			events, unserved, unsupportedAPI := inspectModule(m)
			reg.Set(Status{Plugin: m.Plugin, State: StateInactive, Code: code, Detail: err.Error(), Events: events, Unserved: unserved, UnsupportedAPI: unsupportedAPI})
		}
		return nil, nil
	}
	script, err := WriteScript(filepath.Join(d.StateRoot, "modhost"))
	if err != nil {
		for _, m := range mods {
			events, unserved, unsupportedAPI := inspectModule(m)
			reg.Set(Status{Plugin: m.Plugin, State: StateInactive, Code: CodeStartFailed, Detail: err.Error(), Events: events, Unserved: unserved, UnsupportedAPI: unsupportedAPI})
		}
		return nil, []string{"mod host script: " + err.Error()}
	}
	var out []pluginpkg.InstalledPackage
	for _, m := range mods {
		if reg.Disabled(m.Plugin) {
			continue
		}
		switch strings.ToLower(path.Ext(m.Rel)) {
		case ".jsx", ".tsx":
			reg.Set(Status{Plugin: m.Plugin, State: StateInactive, Code: CodeUnsupportedType, Detail: "JSX and TSX modules need a transform this host does not run"})
			continue
		}
		events, unserved, unsupportedAPI := inspectModule(m)
		reg.Starting(m.Plugin, rt)
		reg.SetInspection(m.Plugin, events, unserved, unsupportedAPI)
		out = append(out, Synthesize(d, m, rt, script))
	}
	return out, warnings
}

// Synthesize builds the runtime package for one mod: the script under the
// resolved runtime, with the module as its argument, tighten-only and killed
// when it stops answering.
func Synthesize(d Deps, m Module, rt Runtime, script string) pluginpkg.InstalledPackage {
	cfg := map[string]any{
		"stateDir":         filepath.Join(d.StateRoot, "mods", m.Plugin),
		"toolNames":        hook.ClaudeToolNames(),
		"toolInputRenames": hook.ClaudeToolInputRenames(),
	}
	if d.Settings.HookBudgetMS > 0 {
		cfg["hookMs"] = d.Settings.HookBudgetMS
	}
	raw, _ := json.Marshal(cfg)
	timeout := 15_000
	if d.Settings.HookBudgetMS > 0 {
		timeout = min(d.Settings.HookBudgetMS+5_000, 60_000)
	}
	spec := &pluginpkg.RuntimeSpec{
		Command:       rt.Path,
		Args:          []string{script, m.Abs, m.Root, m.Plugin, string(raw)},
		Env:           rt.Env,
		TightenOnly:   true,
		DynamicTools:  true,
		KillOnTimeout: true,
		TimeoutMillis: timeout,
		Intercepts:    append([]string(nil), Intercepts...),
		Capabilities:  []string{"interceptors", "ui", "tools", "session.read", "session.submit"},
	}
	launch, _ := json.Marshal(struct {
		Spec    *pluginpkg.RuntimeSpec
		Version string
	}{spec, m.Installed.Version})
	// Synthetic identity selects replacements for launch or version changes;
	// unrelated rebuilds keep adopting the process already running.
	pkg := pluginpkg.Package{Root: m.Root, ManifestKind: m.Installed.ManifestKind, Manifest: pluginpkg.Manifest{Name: m.Plugin, Version: fmt.Sprintf("launch-%x", sha256.Sum256(launch)), Runtime: spec}}
	installed := m.Installed
	return pluginpkg.InstalledPackage{Installed: installed, Package: pkg}
}

// Preview lists a mod's hooks module for the install preview.
func Preview(m Module) (modpreview.Preview, error) {
	pkg, err := os.OpenRoot(m.Root)
	if err != nil {
		return modpreview.Preview{}, err
	}
	defer pkg.Close()
	src, err := pkg.ReadFile(filepath.FromSlash(m.Rel))
	if err != nil {
		return modpreview.Preview{}, err
	}
	return modpreview.Analyze(m.Plugin, m.Rel, src, Served), nil
}

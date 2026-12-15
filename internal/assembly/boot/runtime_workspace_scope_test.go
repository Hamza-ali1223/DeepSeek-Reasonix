package boot

import (
	"context"
	"sync"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/ext/extension"
	"reasonix/internal/ext/extension/sidecar"
	"reasonix/internal/ext/pluginpkg"
)

func TestBootSynthesizesRuntimePackagesOnlyWithTheResolvedWorkspace(t *testing.T) {
	modhostOnce.Do(func() {})
	t.Cleanup(func() {
		sidecar.SetPackageSource(nil)
		modhostOnce = sync.Once{}
		ensureModHost()
	})
	var workspaces []string
	sidecar.SetPackageSource(func(_, workspace string, _ []pluginpkg.InstalledPackage) ([]pluginpkg.InstalledPackage, []string) {
		workspaces = append(workspaces, workspace)
		return nil, nil
	})
	root := testenv.TempDir(t)
	opts := Options{Home: testenv.TempDir(t), RuntimeReload: RuntimeReload{Extensions: &sidecar.Manager{}, Graph: &extension.DependencyGraph{}}}
	if planForPreflight(opts, root, 3) == nil {
		t.Fatal("preflight produced no plan")
	}
	ext := &extensionStage{root: root}
	if _, err := preflightExtensionRuntimes(context.Background(), opts.Home, ext.boot(), opts.Extensions, nil, nil); err != nil {
		t.Fatal(err)
	}
	if len(workspaces) != 2 || workspaces[0] != root || workspaces[1] != root {
		t.Fatalf("package source saw workspaces %v, want the resolved root once for each load", workspaces)
	}
}

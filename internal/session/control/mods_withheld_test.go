package control

import (
	"errors"
	"os"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/ext/modhost"
)

func TestSavingTheModsSwitchOnIsRefusedUntilItIsAvailable(t *testing.T) {
	was := modhost.Complete
	modhost.Complete = false
	t.Cleanup(func() { modhost.Complete = was })
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	on, off := true, false
	c := &Controller{}

	if got := c.ModsSettings(); got.Available {
		t.Fatalf("settings say available while withheld: %+v", got)
	}
	if _, err := c.SaveModsSettings(ModsPatch{Enabled: &on}); !errors.Is(err, ErrModsWithheld) {
		t.Fatalf("turning on = %v, want ErrModsWithheld", err)
	}
	if config.UserMods().Enabled {
		t.Fatal("a refused save still wrote the switch")
	}
	if _, err := c.SaveModsSettings(ModsPatch{Enabled: &off}); err != nil {
		t.Fatalf("turning off while withheld = %v, want it allowed", err)
	}

	modhost.Complete = true
	if _, err := c.SaveModsSettings(ModsPatch{Enabled: &on}); err != nil {
		t.Fatalf("turning on once available = %v", err)
	}
	if !c.ModsSettings().Available || !config.UserMods().Enabled {
		t.Fatal("the switch did not turn on once available")
	}
}

func TestAnUnwritableModSettingsFileNamesModSettings(t *testing.T) {
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	if err := os.Mkdir(config.UserConfigPath(), 0o700); err != nil {
		t.Fatal(err)
	}
	budget := 12000
	_, err := (&Controller{}).SaveModsSettings(ModsPatch{HookBudgetMS: &budget})
	if !errors.Is(err, ErrModsSettingsUnwritable) || errors.Is(err, ErrPeerSettingsUnwritable) {
		t.Fatalf("save = %v, want mod settings' own write identity", err)
	}
}

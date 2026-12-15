package boot

import (
	"strings"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/ext/modhost"
	"reasonix/internal/session/control"
)

// Until the switch is available a mod never runs, whatever the user file says,
// and its status names why.
func TestEffectWithheldBootHandEditedConfigAndSettingsUseTheSameKernelGate(t *testing.T) {
	was := modhost.Complete
	t.Cleanup(func() { modhost.Complete = was })
	installMod(t, denyingMod)
	modhost.Complete = false
	setModsSwitch(t, true)
	res, err := BuildRuntime(t.Context(), Options{Sink: event.Discard})
	if err != nil {
		t.Fatal(err)
	}
	defer res.Controller.Close()
	if got, mods := res.Controller.ModsSettings(), res.Controller.Mods(); got.Available || !got.Enabled || len(mods) != 1 || mods[0].Code != control.ModCodeWithheld {
		t.Fatalf("withheld build and settings disagree: settings=%+v mods=%+v", got, mods)
	}
	modhost.Complete = true
	if got := res.Controller.ModsSettings(); !got.Available {
		t.Fatal("the settings report invented a readiness answer instead of using the kernel gate")
	}
}

func TestEffectAModStaysOffWhileTheSwitchIsWithheldEvenIfTheFileSaysOn(t *testing.T) {
	was := modhost.Complete
	t.Cleanup(func() { modhost.Complete = was })
	_, _, prov := installMod(t, denyingMod)
	modhost.Complete = false
	setModsSwitch(t, true)

	runModTurn(t, prov, "echo FORBIDDEN-ran")
	got := strings.Join(prov.toolResults(), "\n")
	if strings.Contains(got, "mod says") || !strings.Contains(got, "FORBIDDEN-ran") {
		t.Fatalf("a withheld mod still ruled on the call:\n%s", got)
	}
	if st := modhost.Default.Snapshot(); len(st) != 1 || st[0].State != modhost.StateInactive || st[0].Code != modhost.CodeWithheld {
		t.Fatalf("status = %+v, want inactive with %s", st, modhost.CodeWithheld)
	}
}

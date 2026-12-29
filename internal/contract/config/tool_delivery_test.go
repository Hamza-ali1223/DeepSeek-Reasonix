package config

import (
	"testing"

	"reasonix/internal/contract/tooldelivery"
)

func TestToolDeliveryConfigRoundTrip(t *testing.T) {
	c := Default()
	if got := c.ToolDelivery(); got != tooldelivery.Minimal {
		t.Fatalf("default ToolDelivery = %q, want minimal", got)
	}
	if err := c.SetToolDelivery("full"); err != nil {
		t.Fatalf("SetToolDelivery(full): %v", err)
	}
	if got := c.ToolDelivery(); got != tooldelivery.Full {
		t.Fatalf("ToolDelivery after set = %q, want full", got)
	}
	if err := c.SetToolDelivery("bogus"); err == nil {
		t.Fatalf("expected error for invalid delivery mode")
	}

	rendered := RenderTOMLForScope(c, RenderScopeUser)
	loaded, _ := loadScoped(t, rendered, "")
	if got := loaded.ToolDelivery(); got != tooldelivery.Full {
		t.Fatalf("full render round-trip ToolDelivery = %q, want full\n%s", got, rendered)
	}

	deltaRendered := RenderTOMLProjectDelta(c)
	deltaLoaded, _ := loadScoped(t, deltaRendered, "")
	if got := deltaLoaded.ToolDelivery(); got != tooldelivery.Full {
		t.Fatalf("delta render round-trip ToolDelivery = %q, want full\n%s", got, deltaRendered)
	}

	if err := c.SetToolDelivery(""); err != nil {
		t.Fatalf("SetToolDelivery empty: %v", err)
	}
	if got := c.ToolDelivery(); got != tooldelivery.Minimal {
		t.Fatalf("cleared ToolDelivery = %q, want minimal", got)
	}
}

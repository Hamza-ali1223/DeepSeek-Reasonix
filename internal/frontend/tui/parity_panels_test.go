package tui

import (
	"strings"
	"testing"

	"reasonix/internal/base/i18n"
)

func TestOpenPanelsLabelTheStatusLine(t *testing.T) {
	for _, tc := range []struct {
		command string
		want    string
	}{
		{"/setup", i18n.M.SetupTitle},
		{"/model", i18n.M.PickModelTitle},
		{"/provider", i18n.M.PickProviderTitle},
		{"/skills", i18n.M.SkillPickTitle},
		{"/mcp", i18n.M.McpPanelTitle},
	} {
		t.Run(tc.command, func(t *testing.T) {
			m, _ := testModel(t)
			typeText(m, tc.command)
			run(m, press(m, "enter"))
			if got := m.stateText(); !strings.Contains(got, tc.want) {
				t.Fatalf("%s stateText = %q, want %q", tc.command, got, tc.want)
			}
		})
	}
}

func TestMCPAddSlashOpensWizardAndRequiresReview(t *testing.T) {
	prev := mcpReviewDelay
	mcpReviewDelay = 0
	t.Cleanup(func() { mcpReviewDelay = prev })

	m, k := queueModel(t, map[string]any{
		"GET /mcp":          mcpServers(mcpOne),
		"POST /mcp/parse":   rawJSON(parsedDraft),
		"POST /mcp/install": map[string]any{"name": "acme", "state": "ready", "toolCount": 3, "action": "none"},
	})
	queueSend(m, "/mcp add")
	if strings.Contains(k.seen(), "POST /submit") {
		t.Fatalf("/mcp add went to Submit:\n%s", k.seen())
	}
	if m.mcp == nil || m.mcp.input == nil {
		t.Fatalf("/mcp add did not open add wizard: %+v", m.mcp)
	}
	m.insertPaste("npx -y @acme/mcp --token s3cret")
	run(m, press(m, "enter"))
	calls := k.seen()
	if !strings.Contains(calls, "POST /mcp/parse") || strings.Contains(calls, "POST /mcp/install") {
		t.Fatalf("preview should parse without installing:\n%s", calls)
	}
	if v := m.View().Content; !strings.Contains(v, "acme") || !strings.Contains(v, "runs a package fetched at launch") || strings.Contains(v, "s3cret") {
		t.Fatalf("review omitted server/risk or leaked secret:\n%s", v)
	}
	run(m, keyRune(m, 'y'))
	if !strings.Contains(k.seen(), "POST /mcp/install") {
		t.Fatalf("confirmed preview did not install:\n%s", k.seen())
	}
}

func TestMCPAddSlashEscapeRestoresComposer(t *testing.T) {
	m, k := queueModel(t, map[string]any{
		"POST /mcp/parse": rawJSON(parsedDraft),
	})
	queueSend(m, "/mcp add")
	run(m, press(m, "esc"))
	if m.mcp != nil || m.bottomLines().composerAt < 0 {
		t.Fatalf("esc did not restore composer: mcp=%+v composerAt=%d", m.mcp, m.bottomLines().composerAt)
	}
	queueSend(m, "/mcp add npx -y @acme/mcp --token s3cret")
	if !strings.Contains(k.seen(), "POST /mcp/parse") || strings.Contains(k.seen(), "POST /mcp/install") {
		t.Fatalf("inline /mcp add should preview without installing:\n%s", k.seen())
	}
	if m.mcp == nil || m.mcp.review == nil {
		t.Fatalf("inline /mcp add did not open review: %+v", m.mcp)
	}
	run(m, press(m, "esc"))
	if m.mcp != nil || m.bottomLines().composerAt < 0 {
		t.Fatalf("esc from inline review did not restore composer: mcp=%+v", m.mcp)
	}
}

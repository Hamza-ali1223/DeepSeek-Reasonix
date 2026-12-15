package serve

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"reasonix/internal/contract/config"
	"reasonix/internal/ext/modhost"
	"reasonix/internal/session/control"
)

func modRefusal(t *testing.T, resp *http.Response, status int, code string) {
	t.Helper()
	defer resp.Body.Close()
	if resp.StatusCode != status {
		t.Fatalf("status = %d, want %d", resp.StatusCode, status)
	}
	var reason Reason
	if err := json.NewDecoder(resp.Body).Decode(&reason); err != nil {
		t.Fatal(err)
	}
	if reason.Code != code {
		t.Fatalf("refusal = %q, want %q", reason.Code, code)
	}
}

func modTestServer(t *testing.T, allowEdit bool) *httptest.Server {
	t.Helper()
	server := newProviderEditServer(t)
	if allowEdit {
		server.AllowProviderEdit()
	}
	served := httptest.NewServer(operatorHandler(server))
	t.Cleanup(served.Close)
	return served
}

func TestModsRoutesReportReadinessAndPersistOnlyAuthorizedSettings(t *testing.T) {
	was := modhost.Complete
	modhost.Complete = false
	t.Cleanup(func() { modhost.Complete = was })
	served := modTestServer(t, true)
	settings := readJSON[control.ModsSettings](t, served.URL, "/mods/settings")
	if settings.Available || settings.Enabled || settings.HookBudgetMS != 0 || settings.Applies != "next_session" || settings.Path == "" {
		t.Fatalf("fresh settings = %+v", settings)
	}
	listed := readJSON[struct {
		Mods []control.ModStatus `json:"mods"`
	}](t, served.URL, "/mods")
	if len(listed.Mods) != 0 {
		t.Fatalf("no installed mod should return no status: %+v", listed.Mods)
	}

	modRefusal(t, postProvider(t, served.URL, "/mods/settings", `{"enabled":true}`), http.StatusConflict, "mods.withheld")
	for _, bad := range []int{-1, 55001} {
		body, _ := json.Marshal(map[string]int{"hook_budget_ms": bad})
		modRefusal(t, postProvider(t, served.URL, "/mods/settings", string(body)), http.StatusBadRequest, codeModsBadBudget)
	}
	if config.UserMods().Enabled || config.UserMods().HookBudgetMS != 0 {
		t.Fatal("a refused request changed the user file")
	}
	modhost.Complete = true
	for _, good := range []int{0, 55000} {
		body, _ := json.Marshal(map[string]any{"enabled": true, "hook_budget_ms": good})
		resp := postProvider(t, served.URL, "/mods/settings", string(body))
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("budget %d save = %d", good, resp.StatusCode)
		}
		resp.Body.Close()
		if got := readJSON[control.ModsSettings](t, served.URL, "/mods/settings"); !got.Available || !got.Enabled || got.HookBudgetMS != good {
			t.Fatalf("settings after saving %d = %+v", good, got)
		}
	}
	modRefusal(t, postProvider(t, served.URL, "/mods/settings", `{}`), http.StatusBadRequest, codeBadBody)
	modRefusal(t, postProvider(t, served.URL, "/mods/settings", `{"enabled":`), http.StatusBadRequest, codeBadBody)
}

func TestModsRouteProjectsStateWithoutCredentials(t *testing.T) {
	registry := modhost.Default
	modhost.Default = modhost.NewRegistry()
	t.Cleanup(func() { modhost.Default = registry })
	served := modTestServer(t, true)
	modhost.Default.Set(modhost.Status{Plugin: "demo", State: modhost.StateDisabled, Code: modhost.CodeCrashed, Detail: "node Authorization: Bearer abcdef0123456789abcdef", Restarts: 3})
	listed := readJSON[struct {
		Mods []control.ModStatus `json:"mods"`
	}](t, served.URL, "/mods")
	if len(listed.Mods) != 1 || listed.Mods[0].Plugin != "demo" || listed.Mods[0].State != control.ModDisabled || listed.Mods[0].Code != control.ModCodeCrashed {
		t.Fatalf("mod status = %+v", listed.Mods)
	}
	if strings.Contains(listed.Mods[0].Detail, "abcdef") || !strings.Contains(listed.Mods[0].Detail, "[redacted]") {
		t.Fatalf("mod detail exposed a credential: %q", listed.Mods[0].Detail)
	}
}

func TestModSettingsCannotBeWrittenWithoutTheProviderEditGrant(t *testing.T) {
	was := modhost.Complete
	t.Cleanup(func() { modhost.Complete = was })
	modhost.Complete = false
	served := modTestServer(t, false)
	modRefusal(t, postProvider(t, served.URL, "/mods/settings", `{"enabled":false,"hook_budget_ms":5000}`), http.StatusForbidden, "mods.editing_disabled")
	if config.UserMods().Enabled || config.UserMods().HookBudgetMS != 0 {
		t.Fatal("an unauthorized request changed the user file")
	}
}

func TestModSettingsWriteFailureHasItsOwnWireIdentity(t *testing.T) {
	was := modhost.Complete
	modhost.Complete = false
	t.Cleanup(func() { modhost.Complete = was })
	served := modTestServer(t, true)
	if err := os.Remove(config.UserConfigPath()); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(config.UserConfigPath(), 0o700); err != nil {
		t.Fatal(err)
	}
	resp := postProvider(t, served.URL, "/mods/settings", `{"hook_budget_ms":12000}`)
	modRefusal(t, resp, http.StatusInternalServerError, codeModsUnwritable)
}

func TestModSettingsAnUnparsedFileKeepsTheCommonConfigRefusal(t *testing.T) {
	was := modhost.Complete
	modhost.Complete = false
	t.Cleanup(func() { modhost.Complete = was })
	served := modTestServer(t, true)
	if err := os.WriteFile(config.UserConfigPath(), []byte("default_model = [broken\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	modRefusal(t, postProvider(t, served.URL, "/mods/settings", `{"hook_budget_ms":12000}`), http.StatusConflict, "config.unparsed")
}

func TestStatusReportsModsAvailability(t *testing.T) {
	was := modhost.Complete
	t.Cleanup(func() { modhost.Complete = was })
	read := func(complete bool) bool {
		modhost.Complete = complete
		served := modTestServer(t, true)
		resp, err := http.Get(served.URL + "/status")
		if err != nil {
			t.Fatalf("GET /status: %v", err)
		}
		defer resp.Body.Close()
		var body struct {
			ModsAvailable bool `json:"modsAvailable"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
			t.Fatalf("decode /status: %v", err)
		}
		return body.ModsAvailable
	}
	if read(false) {
		t.Fatal("GET /status reported modsAvailable = true while modhost.Complete is false")
	}
	if !read(true) {
		t.Fatal("GET /status reported modsAvailable = false while modhost.Complete is true")
	}
}

func TestModHostDefaultsOffWhileReady(t *testing.T) {
	if !modhost.Complete {
		t.Fatal("modhost.Complete = false, want true once Phase 4 enables readiness")
	}
	served := modTestServer(t, true)
	settings := readJSON[control.ModsSettings](t, served.URL, "/mods/settings")
	if !settings.Available || settings.Enabled {
		t.Fatalf("default settings = %+v, want Available=true and Enabled=false", settings)
	}
	resp, err := http.Get(served.URL + "/status")
	if err != nil {
		t.Fatalf("GET /status: %v", err)
	}
	defer resp.Body.Close()
	var body struct {
		ModsAvailable bool `json:"modsAvailable"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatalf("decode /status: %v", err)
	}
	if !body.ModsAvailable {
		t.Fatal("GET /status reported modsAvailable = false by default")
	}
}

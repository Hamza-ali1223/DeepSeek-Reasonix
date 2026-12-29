package serve

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/assembly/boot"
	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

func TestToolDeliveryRouteStatusLockAndResume(t *testing.T) {
	dir := testenv.TempDir(t)
	home := testenv.TempDir(t)
	t.Setenv("REASONIX_HOME", home)
	t.Setenv("REASONIX_CREDENTIALS_STORE", "file")
	cfgPath := config.UserConfigPath()
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	cfgBody := `default_model = "existing/model-a"

[[providers]]
name = "existing"
kind = "openai"
base_url = "https://example.invalid/v1"
models = ["model-a"]
default = "model-a"
api_key_env = "EXISTING_API_KEY"
`
	if err := os.WriteFile(cfgPath, []byte(cfgBody), 0o600); err != nil {
		t.Fatal(err)
	}
	sessionDir := filepath.Join(testenv.TempDir(t), "sessions")
	ctrl, err := boot.Build(context.Background(), boot.Options{
		Sink:          event.Discard,
		Home:          home,
		WorkspaceRoot: dir,
		SessionDir:    sessionDir,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer ctrl.Close()
	s := New(ctrl, NewBroadcaster(), config.ServeConfig{})
	srv := httptest.NewServer(operatorHandler(s))
	defer srv.Close()

	type statusSnap struct {
		ToolDelivery          string `json:"toolDelivery"`
		ToolDeliveryLocked    bool   `json:"toolDeliveryLocked"`
		ToolDeliveryEstimates struct {
			Minimal struct {
				TotalTokens int `json:"totalTokens"`
				ToolTokens  int `json:"toolTokens"`
				ToolCount   int `json:"toolCount"`
			} `json:"minimal"`
			Full struct {
				TotalTokens int `json:"totalTokens"`
				ToolTokens  int `json:"toolTokens"`
				ToolCount   int `json:"toolCount"`
			} `json:"full"`
		} `json:"toolDeliveryEstimates"`
	}

	st := readJSON[statusSnap](t, srv.URL, "/status")
	if st.ToolDelivery != "minimal" || st.ToolDeliveryLocked {
		t.Fatalf("initial status = %+v, want minimal unlocked", st)
	}
	if st.ToolDeliveryEstimates.Minimal.TotalTokens <= 0 || st.ToolDeliveryEstimates.Full.TotalTokens <= st.ToolDeliveryEstimates.Minimal.TotalTokens {
		t.Fatalf("unexpected estimates: %+v", st.ToolDeliveryEstimates)
	}

	// Invalid mode → 400 settings.unknown_tool_delivery
	badResp, err := http.Post(srv.URL+"/tool-delivery", "application/json", bytes.NewBufferString(`{"mode":"bogus"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer badResp.Body.Close()
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("invalid mode status = %d, want 400", badResp.StatusCode)
	}

	// Pre-Turn-1 switch to full → 204
	okResp, err := http.Post(srv.URL+"/tool-delivery", "application/json", bytes.NewBufferString(`{"mode":"full"}`))
	if err != nil {
		t.Fatal(err)
	}
	okResp.Body.Close()
	if okResp.StatusCode != http.StatusNoContent {
		t.Fatalf("pre-turn switch status = %d, want 204", okResp.StatusCode)
	}
	st = readJSON[statusSnap](t, srv.URL, "/status")
	if st.ToolDelivery != "full" || st.ToolDeliveryLocked {
		t.Fatalf("after switch status = %+v, want full unlocked", st)
	}

	// Simulate Turn 1 and snapshot to disk.
	fullPath := sessionstore.NewSessionPath(sessionDir, "full-test")
	s.ctl().(*control.Controller).AdoptHistory([]provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "hello"},
		{Role: provider.RoleAssistant, Content: "hi"},
	}, fullPath)
	if err := s.ctl().Snapshot(); err != nil {
		t.Fatalf("snapshot: %v", err)
	}

	// Post-Turn-1 switch → 409 settings.tool_delivery_locked
	lockResp, err := http.Post(srv.URL+"/tool-delivery", "application/json", bytes.NewBufferString(`{"mode":"minimal"}`))
	if err != nil {
		t.Fatal(err)
	}
	var refusalBody struct {
		Code string `json:"code"`
	}
	_ = json.NewDecoder(lockResp.Body).Decode(&refusalBody)
	lockResp.Body.Close()
	if lockResp.StatusCode != http.StatusConflict || refusalBody.Code != "settings.tool_delivery_locked" {
		t.Fatalf("post-turn switch = %d (%q), want 409 settings.tool_delivery_locked", lockResp.StatusCode, refusalBody.Code)
	}

	// Create a legacy session without tool_delivery in BranchMeta, resume it → defaults to minimal + locked.
	legacyPath := sessionstore.NewSessionPath(s.ctl().SessionDir(), "legacy")
	legacySess := sessionstore.NewSession("sys")
	legacySess.Messages = []provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "old prompt"},
		{Role: provider.RoleAssistant, Content: "old reply"},
	}
	if err := legacySess.Save(legacyPath); err != nil {
		t.Fatalf("save legacy: %v", err)
	}
	if err := sessionstore.SaveBranchMeta(legacyPath, sessionstore.BranchMeta{ID: sessionstore.BranchID(legacyPath)}); err != nil {
		t.Fatalf("save legacy meta: %v", err)
	}
	resLegacy, err := http.Post(srv.URL+"/resume", "application/json", bytes.NewBufferString(`{"path":`+jsonString(legacyPath)+`}`))
	if err != nil {
		t.Fatal(err)
	}
	resLegacy.Body.Close()
	if resLegacy.StatusCode != http.StatusNoContent {
		t.Fatalf("resume legacy status = %d", resLegacy.StatusCode)
	}
	st = readJSON[statusSnap](t, srv.URL, "/status")
	if st.ToolDelivery != "minimal" || !st.ToolDeliveryLocked {
		t.Fatalf("resumed legacy status = %+v, want minimal locked", st)
	}

	// Resume the full session → restores full + locked.
	resFull, err := http.Post(srv.URL+"/resume", "application/json", bytes.NewBufferString(`{"path":`+jsonString(fullPath)+`}`))
	if err != nil {
		t.Fatal(err)
	}
	resFull.Body.Close()
	if resFull.StatusCode != http.StatusNoContent {
		t.Fatalf("resume full status = %d", resFull.StatusCode)
	}
	st = readJSON[statusSnap](t, srv.URL, "/status")
	if st.ToolDelivery != "full" || !st.ToolDeliveryLocked {
		t.Fatalf("resumed full status = %+v, want full locked", st)
	}
}

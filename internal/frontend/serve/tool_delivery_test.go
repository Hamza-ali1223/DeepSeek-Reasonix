package serve

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/assembly/boot"
	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/agentcomposition"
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

// toolDeliveryPane is a local pane running existing/model-a on minimal, beside
// a configured model-b, assembled the way Studio assembles one.
func toolDeliveryPane(t *testing.T, opts boot.Options) (*Server, *httptest.Server) {
	t.Helper()
	home := testenv.TempDir(t)
	t.Setenv("REASONIX_HOME", home)
	t.Setenv("REASONIX_CREDENTIALS_STORE", "file")
	closeSharedCatalogsOnCleanup(t)
	cfgPath := config.UserConfigPath()
	if err := os.MkdirAll(filepath.Dir(cfgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	cfgBody := `default_model = "existing/model-a"

[[providers]]
name = "existing"
kind = "openai"
base_url = "https://example.invalid/v1"
models = ["model-a", "model-b"]
default = "model-a"
api_key_env = "EXISTING_API_KEY"
`
	if err := os.WriteFile(cfgPath, []byte(cfgBody), 0o600); err != nil {
		t.Fatal(err)
	}
	opts.Sink, opts.Home = event.Discard, home
	opts.WorkspaceRoot = testenv.TempDir(t)
	opts.SessionDir = filepath.Join(testenv.TempDir(t), "sessions")
	ctrl, err := boot.Build(t.Context(), opts)
	if err != nil {
		t.Fatal(err)
	}
	s := New(ctrl, NewBroadcaster(), config.ServeConfig{})
	t.Cleanup(func() { s.ctl().Close() })
	srv := httptest.NewServer(operatorHandler(s))
	t.Cleanup(srv.Close)
	return s, srv
}

func saveToolDeliverySession(t *testing.T, s *Server, binding *agentcomposition.Binding, meta sessionstore.BranchMeta) string {
	t.Helper()
	path := sessionstore.NewSessionPath(s.ctl().SessionDir(), "saved")
	sess := sessionstore.NewSession("sys")
	if binding != nil {
		sess.BindComposition(binding)
	}
	sess.Add(provider.Message{Role: provider.RoleUser, Content: "hello"})
	sess.Add(provider.Message{Role: provider.RoleAssistant, Content: "hi"})
	if err := sess.Save(path); err != nil {
		t.Fatal(err)
	}
	if err := sessionstore.UpdateBranchMeta(path, false, func(m *sessionstore.BranchMeta) error {
		m.Model, m.ParentID, m.ToolDelivery = meta.Model, meta.ParentID, meta.ToolDelivery
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	return path
}

func resumeStatus(t *testing.T, srv *httptest.Server, path string) int {
	t.Helper()
	resp, err := http.Post(srv.URL+"/resume", "application/json", bytes.NewBufferString(`{"path":`+jsonString(path)+`}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	return resp.StatusCode
}

func assertToolDelivery(t *testing.T, srv *httptest.Server, path, want string) {
	t.Helper()
	st := readJSON[struct {
		ToolDelivery       string `json:"toolDelivery"`
		ToolDeliveryLocked bool   `json:"toolDeliveryLocked"`
	}](t, srv.URL, "/status")
	if st.ToolDelivery != want || !st.ToolDeliveryLocked {
		t.Errorf("status = %+v, want %s locked", st, want)
	}
	meta, ok, err := sessionstore.LoadBranchMeta(path)
	if err != nil || !ok || meta.ToolDelivery != want {
		t.Errorf("on disk tool_delivery = %q (ok=%v err=%v), want %s", meta.ToolDelivery, ok, err, want)
	}
}

// Every way a resume can settle its model has to leave the session on the
// delivery mode it was locked to, live and on disk.
func TestResumeKeepsToolDeliveryAcrossModelOutcomes(t *testing.T) {
	for _, tc := range []struct {
		name, model, parent string
		failBuild           bool
		wantStatus          int
		wantModel           string
	}{
		{name: "session on another model", model: "existing/model-b", wantStatus: 204, wantModel: "existing/model-b"},
		{name: "session on the pane's model", model: "existing/model-a", wantStatus: 204, wantModel: "existing/model-a"},
		{name: "session on a removed model", model: "gone/removed", wantStatus: 204, wantModel: "existing/model-a"},
		{name: "session whose model cannot be built", model: "existing/model-b", failBuild: true, wantStatus: 204, wantModel: "existing/model-a"},
		{name: "branch on another model", model: "existing/model-b", parent: "root", wantStatus: 204, wantModel: "existing/model-b"},
		{name: "branch on the pane's model", model: "existing/model-a", parent: "root", wantStatus: 204, wantModel: "existing/model-a"},
		{name: "branch on a removed model", model: "gone/removed", parent: "root", wantStatus: 204, wantModel: "existing/model-a"},
		{name: "branch whose model cannot be built", model: "existing/model-b", parent: "root", failBuild: true, wantStatus: 500, wantModel: "existing/model-a"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, srv := toolDeliveryPane(t, boot.Options{})
			if s.resolver != nil || s.ctl().ToolDelivery() != "minimal" {
				t.Fatal("want a local pane on minimal")
			}
			if tc.failBuild {
				s.buildController = func(context.Context, string) (*control.Controller, error) {
					return nil, errors.New("provider unavailable")
				}
			}
			path := saveToolDeliverySession(t, s, nil, sessionstore.BranchMeta{Model: tc.model, ParentID: tc.parent, ToolDelivery: "full"})
			if got := resumeStatus(t, srv, path); got != tc.wantStatus {
				t.Fatalf("POST /resume = %d, want %d", got, tc.wantStatus)
			}
			if got := s.ctl().ModelRef(); got != tc.wantModel {
				t.Errorf("resumed on %q, want %q", got, tc.wantModel)
			}
			assertToolDelivery(t, srv, path, "full")
		})
	}
}

// Crossing the composition boundary replaces the controller, and the mode
// follows the session being opened rather than the pane it replaces.
func TestResumeAcrossCompositionsFollowsTheTargetToolDelivery(t *testing.T) {
	const composition = "builtin:minimal"
	for _, mode := range []string{"full", "minimal"} {
		other := map[string]string{"full": "minimal", "minimal": "full"}[mode]
		t.Run("composition to standard "+mode, func(t *testing.T) {
			s, srv := toolDeliveryPane(t, boot.Options{AgentComposition: composition, ToolDelivery: other})
			if s.ctl().(*control.Controller).CompositionBinding() == nil {
				t.Fatal("pane has no composition")
			}
			path := saveToolDeliverySession(t, s, nil, sessionstore.BranchMeta{Model: "existing/model-a", ToolDelivery: mode})
			if got := resumeStatus(t, srv, path); got != http.StatusNoContent {
				t.Fatalf("POST /resume = %d", got)
			}
			assertToolDelivery(t, srv, path, mode)
		})
		t.Run("standard to composition "+mode, func(t *testing.T) {
			s, srv := toolDeliveryPane(t, boot.Options{ToolDelivery: other})
			bound, err := boot.Build(t.Context(), boot.Options{Sink: event.Discard, Home: os.Getenv("REASONIX_HOME"),
				WorkspaceRoot: s.ctl().WorkspaceRoot(), SessionDir: s.ctl().SessionDir(), AgentComposition: composition})
			if err != nil {
				t.Fatal(err)
			}
			binding := bound.CompositionBinding()
			bound.Close()
			path := saveToolDeliverySession(t, s, binding, sessionstore.BranchMeta{Model: "existing/model-a", ToolDelivery: mode})
			if got := resumeStatus(t, srv, path); got != http.StatusNoContent {
				t.Fatalf("POST /resume = %d", got)
			}
			if s.ctl().(*control.Controller).CompositionBinding() == nil {
				t.Fatal("resumed without the session's composition")
			}
			assertToolDelivery(t, srv, path, mode)
		})
	}
}

func TestRebuildOptionsKeepsToolDelivery(t *testing.T) {
	ctrl := control.New(control.Options{})
	defer ctrl.Close()
	ctrl.RestoreToolDelivery("full")
	s := New(ctrl, NewBroadcaster(), config.ServeConfig{})
	if got := s.rebuildOptions(ctrl, "ref").ToolDelivery; got != "full" {
		t.Fatalf("rebuild ToolDelivery = %q, want full", got)
	}
}

func TestCompositionReplacementsCarryToolDeliveryOnlyWithTheConversation(t *testing.T) {
	record := func(s *Server) *boot.Options {
		var got boot.Options
		build := s.compositionAssembly.build
		s.compositionAssembly.build = func(ctx context.Context, opts boot.Options) (*boot.BuildResult, error) {
			got = opts
			return build(ctx, opts)
		}
		return &got
	}
	t.Run("switch keeps it", func(t *testing.T) {
		s, old := compositionSwitchFixture(t)
		old.RestoreToolDelivery("full")
		opts := record(s)
		if err := old.SelectAgentComposition(t.Context(), "user:alternate"); err != nil {
			t.Fatal(err)
		}
		if opts.ToolDelivery != "full" || s.ctl().ToolDelivery() != "full" {
			t.Fatalf("built %q, live %q, want full", opts.ToolDelivery, s.ctl().ToolDelivery())
		}
	})
	t.Run("new chat starts over", func(t *testing.T) {
		s, old := compositionSwitchFixture(t)
		old.RestoreToolDelivery("full")
		opts := record(s)
		if err := old.NewSession(); err != nil {
			t.Fatal(err)
		}
		if opts.ToolDelivery != "" || s.ctl().ToolDelivery() != "minimal" {
			t.Fatalf("built %q, live %q, want the default for a new chat", opts.ToolDelivery, s.ctl().ToolDelivery())
		}
	})
}

func TestResumeRefusedOverATornSidecarLosesNothing(t *testing.T) {
	s, srv := toolDeliveryPane(t, boot.Options{})
	path := saveToolDeliverySession(t, s, nil, sessionstore.BranchMeta{Model: "existing/model-b", ToolDelivery: "full"})
	sidecar := sessionstore.BranchMetaPath(path)
	intact, err := os.ReadFile(sidecar)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(sidecar, intact[:len(intact)/2], 0o600); err != nil {
		t.Fatal(err)
	}
	if got := resumeStatus(t, srv, path); got != http.StatusInternalServerError {
		t.Fatalf("POST /resume = %d, want 500", got)
	}
	if err := os.WriteFile(sidecar, intact, 0o600); err != nil {
		t.Fatal(err)
	}
	if got := resumeStatus(t, srv, path); got != http.StatusNoContent {
		t.Fatalf("POST /resume after the sidecar healed = %d", got)
	}
	assertToolDelivery(t, srv, path, "full")
}

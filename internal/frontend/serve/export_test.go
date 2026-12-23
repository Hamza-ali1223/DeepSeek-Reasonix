package serve

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/session/control"
)

func exportServer(t *testing.T) *httptest.Server {
	t.Helper()
	bc := NewBroadcaster()
	opts := control.Options{Runner: fakeRunner{}, WorkspaceRoot: testenv.TempDir(t), Sink: bc}
	srv := httptest.NewServer(operatorHandler(New(control.New(opts), bc, config.ServeConfig{})))
	t.Cleanup(srv.Close)
	return srv
}

// An empty body is the old request and still means Markdown; a named format is
// read; anything else is refused with a code before the kernel is asked.
func TestExportRouteReadsTheFormat(t *testing.T) {
	srv := exportServer(t)
	for _, tc := range []struct {
		name, body string
		status     int
		code       string
	}{
		{"no body", "", http.StatusOK, ""},
		{"markdown", `{"format":"md"}`, http.StatusOK, ""},
		{"json", `{"format":"json"}`, http.StatusOK, ""},
		{"unknown", `{"format":"pdf"}`, http.StatusBadRequest, "export.unknown_format"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp, err := http.Post(srv.URL+"/sessions/export", "application/json", strings.NewReader(tc.body))
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != tc.status {
				t.Fatalf("status = %d, want %d", resp.StatusCode, tc.status)
			}
			if tc.code == "" {
				return
			}
			var got Reason
			if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
				t.Fatal(err)
			}
			if got.Code != tc.code {
				t.Fatalf("code = %q, want %q", got.Code, tc.code)
			}
		})
	}
}

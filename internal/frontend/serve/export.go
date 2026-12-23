package serve

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"reasonix/internal/session/control"
)

// conversationExporter is the controller's export capability.
type conversationExporter interface {
	ExportConversation(format control.ExportFormat) (path string, messages int, err error)
}

func (s *Server) registerExportRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /sessions/export", s.exportConversation)
}

// exportConversation saves the conversation in the workspace the kernel runs
// in and answers where; messages 0 means there was nothing to save. An empty
// body asks for Markdown.
func (s *Server) exportConversation(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Format string `json:"format"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		badBody(w)
		return
	}
	format, err := control.ParseExportFormat(body.Format)
	if err != nil {
		refuse(w, http.StatusBadRequest, "export.unknown_format", "export format must be md or json", map[string]any{"format": body.Format})
		return
	}
	ex, ok := s.ctl().(conversationExporter)
	if !ok {
		writeErr(w, http.StatusNotImplemented, errors.New("this kernel cannot export"))
		return
	}
	path, n, err := ex.ExportConversation(format)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, err)
		return
	}
	writeJSON(w, map[string]any{"path": path, "messages": n})
}

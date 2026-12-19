package sessionstore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/contract/provider"
	"reasonix/internal/state/store"
	"reasonix/internal/base/testenv"
)

func TestDigestSizeAndPrefixFromBaselineBitIdentical(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "session.jsonl")
	s := NewSession("")
	s.Add(provider.Message{Role: provider.RoleUser, Content: "hello"})
	s.Add(provider.Message{Role: provider.RoleAssistant, Content: "world"})
	if err := s.Save(path); err != nil {
		t.Fatalf("initial save: %v", err)
	}

	s.Add(provider.Message{Role: provider.RoleUser, Content: "follow-up"})
	s.Add(provider.Message{Role: provider.RoleAssistant, Content: "answer", ReasoningContent: "thought"})
	msgs, version, rewriteVersion := s.SnapshotWithVersion()

	gotDigest, gotSize, gotPrefix, _, err := s.digestSizeAndPrefixFromBaseline(context.Background(), path, msgs, version, rewriteVersion)
	if err != nil {
		t.Fatalf("incremental digest: %v", err)
	}
	wantDigest, wantSize, wantPrefix, err := digestSizeAndPrefix(context.Background(), msgs, s.diskPrefixLen(path))
	if err != nil {
		t.Fatalf("full digest: %v", err)
	}
	if gotDigest != wantDigest || gotSize != wantSize || gotPrefix != wantPrefix {
		t.Fatalf("mismatch:\ngot  (%x, %d, %x)\nwant (%x, %d, %x)", gotDigest, gotSize, gotPrefix, wantDigest, wantSize, wantPrefix)
	}

	// Mutating an earlier message via Replace bumps rewriteVersion and must still match full digest.
	edited := append([]provider.Message(nil), msgs...)
	edited[0].Content = "edited"
	s.Replace(edited)
	msgs2, version2, rewriteVersion2 := s.SnapshotWithVersion()
	gotDigest2, gotSize2, gotPrefix2, _, err := s.digestSizeAndPrefixFromBaseline(context.Background(), path, msgs2, version2, rewriteVersion2)
	if err != nil {
		t.Fatalf("post-rewrite digest: %v", err)
	}
	wantDigest2, wantSize2, wantPrefix2, err := digestSizeAndPrefix(context.Background(), msgs2, s.diskPrefixLen(path))
	if err != nil {
		t.Fatalf("full post-rewrite digest: %v", err)
	}
	if gotDigest2 != wantDigest2 || gotSize2 != wantSize2 || gotPrefix2 != wantPrefix2 {
		t.Fatalf("post-rewrite mismatch:\ngot  (%x, %d, %x)\nwant (%x, %d, %x)", gotDigest2, gotSize2, gotPrefix2, wantDigest2, wantSize2, wantPrefix2)
	}
}

func TestFastSnapshotDecisionWithEarlierImageAndBlobDirStamp(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "session.jsonl")
	s := NewSession("")
	s.Add(provider.Message{
		Role:    provider.RoleUser,
		Content: "look at this",
		Images:  []string{"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="},
	})
	s.Add(provider.Message{Role: provider.RoleAssistant, Content: "seen"})
	if err := s.Save(path); err != nil {
		t.Fatalf("save with image: %v", err)
	}

	// Appending plain text after an image turn must stay on the fast path.
	s.Add(provider.Message{Role: provider.RoleUser, Content: "next question"})
	msgs, version, rewriteVersion := s.SnapshotWithVersion()
	_, _, prefix, _, err := s.digestSizeAndPrefixFromBaseline(context.Background(), path, msgs, version, rewriteVersion)
	if err != nil {
		t.Fatalf("digest: %v", err)
	}
	decision, ok := s.fastSnapshotDecision(path, msgs, prefix)
	if !ok || !decision.appendOnly || decision.appendFrom != 2 {
		t.Fatalf("expected fast append-only decision after image turn, got ok=%v decision=%+v", ok, decision)
	}

	// Tampering with the blobs directory must disarm the fast path so loadSnapshotBaseline can heal it.
	blobsDir := store.SessionBlobsDir(path)
	if err := os.RemoveAll(blobsDir); err != nil {
		t.Fatalf("remove blobs dir: %v", err)
	}
	if _, ok := s.fastSnapshotDecision(path, msgs, prefix); ok {
		t.Fatalf("expected fast path to disarm after blobs dir removal")
	}
}

func TestProviderVisibleFingerprintStreamingBitIdentical(t *testing.T) {
	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "a < b & c > d", Images: []string{"img1"}},
		{
			Role:             provider.RoleAssistant,
			Content:          "ok",
			ReasoningContent: "think",
			ToolCalls: []provider.ToolCall{
				{ID: "c1", Name: "bash", Arguments: `{"cmd":"echo 1"}`, ThoughtSignature: "sig"},
			},
			ResponsesItems: []json.RawMessage{json.RawMessage(`{"type":"reasoning","id":"r1"}`)},
		},
		{Role: provider.RoleTool, ToolCallID: "c1", Name: "bash", Content: "1\n"},
	}

	// Reference implementation matching the original json.Marshal(wire) contract.
	type wireCall struct {
		ID               string `json:"id,omitempty"`
		Name             string `json:"name,omitempty"`
		Arguments        string `json:"args,omitempty"`
		ThoughtSignature string `json:"ts,omitempty"`
	}
	type wireMsg struct {
		Role               string            `json:"r"`
		Content            string            `json:"c,omitempty"`
		Images             []string          `json:"img,omitempty"`
		ReasoningContent   string            `json:"rc,omitempty"`
		ReasoningID        string            `json:"rid,omitempty"`
		ReasoningStatus    string            `json:"rst,omitempty"`
		ReasoningSignature string            `json:"rsig,omitempty"`
		ToolCallID         string            `json:"tid,omitempty"`
		Name               string            `json:"n,omitempty"`
		ToolCalls          []wireCall        `json:"tc,omitempty"`
		ResponsesItems     []json.RawMessage `json:"ri,omitempty"`
	}
	wire := make([]wireMsg, 0, len(msgs))
	for _, m := range msgs {
		wm := wireMsg{
			Role: string(m.Role), Content: m.Content, Images: m.Images,
			ReasoningContent: m.ReasoningContent, ReasoningID: m.ReasoningID,
			ReasoningStatus: m.ReasoningStatus, ReasoningSignature: m.ReasoningSignature,
			ToolCallID: m.ToolCallID, Name: m.Name, ResponsesItems: m.ResponsesItems,
		}
		for _, tc := range m.ToolCalls {
			wm.ToolCalls = append(wm.ToolCalls, wireCall{ID: tc.ID, Name: tc.Name, Arguments: tc.Arguments, ThoughtSignature: tc.ThoughtSignature})
		}
		wire = append(wire, wm)
	}
	raw, err := json.Marshal(wire)
	if err != nil {
		t.Fatalf("marshal reference: %v", err)
	}
	sum := sha256.Sum256(raw)
	want := hex.EncodeToString(sum[:16])

	if got := ProviderVisibleFingerprint(msgs); got != want {
		t.Fatalf("ProviderVisibleFingerprint mismatch: got %s, want %s", got, want)
	}
	if got := ProviderVisibleFingerprint(nil); got != func() string { s := sha256.Sum256([]byte("[]")); return hex.EncodeToString(s[:16]) }() {
		t.Fatalf("empty ProviderVisibleFingerprint mismatch: %s", got)
	}
}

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

	// Replace mutating msgs[0] while producing len == st.disk.n + 1 must disarm the fast baseline.
	sReplace := NewSession("")
	sReplace.Add(provider.Message{Role: provider.RoleUser, Content: "orig-u"})
	sReplace.Add(provider.Message{Role: provider.RoleAssistant, Content: "orig-a"})
	replacePath := filepath.Join(dir, "replace.jsonl")
	if err := sReplace.Save(replacePath); err != nil {
		t.Fatalf("save replace baseline: %v", err)
	}
	baseMsgs := sReplace.Snapshot()
	baseMsgs[0].Content = "mutated-prefix"
	baseMsgs = append(baseMsgs, provider.Message{Role: provider.RoleUser, Content: "plus-one"})
	sReplace.Replace(baseMsgs)
	rMsgs, rVer, rRew := sReplace.SnapshotWithVersion()
	rDigest, rSize, rPrefix, _, err := sReplace.digestSizeAndPrefixFromBaseline(context.Background(), replacePath, rMsgs, rVer, rRew)
	if err != nil {
		t.Fatalf("replace digest: %v", err)
	}
	wDigest, wSize, wPrefix, err := digestSizeAndPrefix(context.Background(), rMsgs, sReplace.diskPrefixLen(replacePath))
	if err != nil {
		t.Fatalf("full replace digest: %v", err)
	}
	if rDigest != wDigest || rSize != wSize || rPrefix != wPrefix {
		t.Fatalf("Replace +1 prefix mutation mismatch:\ngot  (%x, %d, %x)\nwant (%x, %d, %x)", rDigest, rSize, rPrefix, wDigest, wSize, wPrefix)
	}
	if _, ok := sReplace.fastSnapshotDecision(replacePath, rMsgs, rPrefix); ok {
		t.Fatalf("expected fastSnapshotDecision to disarm after Replace")
	}

	// CloneWithMessages mutating msgs[0] with len == st.disk.n + 1 must also disarm the fast baseline.
	sCloneBase := NewSession("")
	sCloneBase.Add(provider.Message{Role: provider.RoleUser, Content: "c-u"})
	sCloneBase.Add(provider.Message{Role: provider.RoleAssistant, Content: "c-a"})
	clonePath := filepath.Join(dir, "clone.jsonl")
	if err := sCloneBase.Save(clonePath); err != nil {
		t.Fatalf("save clone baseline: %v", err)
	}
	cMut := sCloneBase.Snapshot()
	cMut[0].Content = "clone-mutated"
	cMut = append(cMut, provider.Message{Role: provider.RoleUser, Content: "plus-one"})
	cloned := sCloneBase.CloneWithMessages(cMut)
	cMsgs, cVer, cRew := cloned.SnapshotWithVersion()
	cDigest, cSize, cPrefix, _, err := cloned.digestSizeAndPrefixFromBaseline(context.Background(), clonePath, cMsgs, cVer, cRew)
	if err != nil {
		t.Fatalf("clone digest: %v", err)
	}
	cwDigest, cwSize, cwPrefix, err := digestSizeAndPrefix(context.Background(), cMsgs, cloned.diskPrefixLen(clonePath))
	if err != nil {
		t.Fatalf("full clone digest: %v", err)
	}
	if cDigest != cwDigest || cSize != cwSize || cPrefix != cwPrefix {
		t.Fatalf("CloneWithMessages +1 prefix mutation mismatch:\ngot  (%x, %d, %x)\nwant (%x, %d, %x)", cDigest, cSize, cPrefix, cwDigest, cwSize, cwPrefix)
	}
	if _, ok := cloned.fastSnapshotDecision(clonePath, cMsgs, cPrefix); ok {
		t.Fatalf("expected fastSnapshotDecision to disarm after CloneWithMessages mutation")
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

	// Truncating an existing blob file in-place (without changing directory mtime) must disarm the fast path.
	blobsDir := store.SessionBlobsDir(path)
	blobPath, ok := sessionImageBlobPath(blobsDir, sessionImageKey(msgs[0].Images[0]))
	if !ok {
		t.Fatalf("expected valid blob path")
	}
	if err := os.WriteFile(blobPath, []byte("x"), 0o600); err != nil {
		t.Fatalf("truncate blob in-place: %v", err)
	}
	if _, ok := s.fastSnapshotDecision(path, msgs, prefix); ok {
		t.Fatalf("expected fast path to disarm after in-place blob truncation")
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

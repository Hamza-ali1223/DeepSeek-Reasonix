package sessionstore

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
)

func seedLongSession(n int) *Session {
	s := NewSession("")
	body := strings.Repeat("detailed assistant response with code and reasoning. ", 20)
	for i := range n {
		role := provider.RoleUser
		if i%2 == 1 {
			role = provider.RoleAssistant
		}
		s.Add(provider.Message{
			Role:    role,
			Content: fmt.Sprintf("turn-%03d: %s", i, body),
		})
	}
	return s
}

func TestRefreshDiskMetaStampPreservesFastPathAndRejectsDigestMismatch(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "session.jsonl")
	s := seedLongSession(20)
	if err := s.Save(path); err != nil {
		t.Fatal(err)
	}
	preview, turns := SessionPreviewFromMessages(s.Snapshot())
	if err := UpdateSessionMeta(path, "deepseek-chat", preview, turns, true); err != nil {
		t.Fatal(err)
	}
	if err := SetBranchToolDelivery(path, "minimal"); err != nil {
		t.Fatal(err)
	}
	s.RefreshDiskMetaStamp(path)

	s.Add(provider.Message{Role: provider.RoleUser, Content: "next"})
	msgs, ver, rew := s.SnapshotWithVersion()
	_, _, prefix, _, err := s.digestSizeAndPrefixFromBaseline(context.Background(), path, msgs, ver, rew)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := s.fastSnapshotDecision(path, msgs, prefix); !ok {
		t.Fatal("expected fastSnapshotDecision to stay armed after RefreshDiskMetaStamp")
	}

	// Corrupt ContentDigest at the same revision: RefreshDiskMetaStamp must refuse to arm it.
	meta, ok, err := loadBranchMetaRetry(path)
	if err != nil || !ok {
		t.Fatalf("load meta: %v %v", ok, err)
	}
	meta.ContentDigest = "deadbeef"
	if err := saveBranchMeta(path, meta, false); err != nil {
		t.Fatal(err)
	}
	s.RefreshDiskMetaStamp(path)
	if _, ok := s.fastSnapshotDecision(path, msgs, prefix); ok {
		t.Fatal("RefreshDiskMetaStamp must not adopt a meta stamp whose ContentDigest disagrees")
	}
}

func TestLoadSessionArmsFastSaveBaseline(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "session.jsonl")
	s := seedLongSession(20)
	if err := s.Save(path); err != nil {
		t.Fatal(err)
	}
	loaded, err := LoadSession(path)
	if err != nil {
		t.Fatal(err)
	}
	loaded.Add(provider.Message{Role: provider.RoleUser, Content: "after-load"})
	msgs, ver, rew := loaded.SnapshotWithVersion()
	_, _, prefix, _, err := loaded.digestSizeAndPrefixFromBaseline(context.Background(), path, msgs, ver, rew)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := loaded.fastSnapshotDecision(path, msgs, prefix); !ok {
		t.Fatal("expected first append after clean LoadSession to hit fastSnapshotDecision")
	}
}

func BenchmarkFastSaveWithControllerMetaSequence200(b *testing.B) {
	dir := testenv.TempDir(b)
	path := filepath.Join(dir, "session.jsonl")
	s := seedLongSession(200)
	if err := s.Save(path); err != nil {
		b.Fatal(err)
	}
	preview, turns := SessionPreviewFromMessages(s.Snapshot())
	if err := UpdateSessionMeta(path, "deepseek-chat", preview, turns, true); err != nil {
		b.Fatal(err)
	}
	if err := SetBranchToolDelivery(path, "minimal"); err != nil {
		b.Fatal(err)
	}
	s.RefreshDiskMetaStamp(path)

	var fastHits int
	b.ResetTimer()
	for i := range b.N {
		s.Add(provider.Message{
			Role:    provider.RoleUser,
			Content: fmt.Sprintf("append-%d", i),
		})
		b.StopTimer()
		msgs, ver, rew := s.SnapshotWithVersion()
		_, _, prefix, _, err := s.digestSizeAndPrefixFromBaseline(context.Background(), path, msgs, ver, rew)
		if err != nil {
			b.Fatal(err)
		}
		if _, ok := s.fastSnapshotDecision(path, msgs, prefix); ok {
			fastHits++
		}
		b.StartTimer()
		if err := s.Save(path); err != nil {
			b.Fatal(err)
		}
		preview, turns = SessionPreviewFromMessages(s.Snapshot())
		if err := UpdateSessionMeta(path, "deepseek-chat", preview, turns, true); err != nil {
			b.Fatal(err)
		}
		if err := SetBranchToolDelivery(path, "minimal"); err != nil {
			b.Fatal(err)
		}
		s.RefreshDiskMetaStamp(path)
	}
	b.StopTimer()
	b.ReportMetric(float64(fastHits)/float64(b.N)*100, "fast_hit_%")
}

func BenchmarkFastSaveAfterLoad200(b *testing.B) {
	dir := testenv.TempDir(b)
	path := filepath.Join(dir, "session.jsonl")
	s := seedLongSession(200)
	if err := s.Save(path); err != nil {
		b.Fatal(err)
	}

	var fastHits int
	b.ResetTimer()
	for i := range b.N {
		b.StopTimer()
		loaded, err := LoadSession(path)
		if err != nil {
			b.Fatal(err)
		}
		loaded.Add(provider.Message{
			Role:    provider.RoleUser,
			Content: fmt.Sprintf("post-load-%d", i),
		})
		msgs, ver, rew := loaded.SnapshotWithVersion()
		_, _, prefix, _, err := loaded.digestSizeAndPrefixFromBaseline(context.Background(), path, msgs, ver, rew)
		if err != nil {
			b.Fatal(err)
		}
		if _, ok := loaded.fastSnapshotDecision(path, msgs, prefix); ok {
			fastHits++
		}
		b.StartTimer()
		if err := loaded.Save(path); err != nil {
			b.Fatal(err)
		}
	}
	b.StopTimer()
	b.ReportMetric(float64(fastHits)/float64(b.N)*100, "fast_hit_%")
}

package sessionstore

import (
	"context"
	"crypto/sha256"
	"encoding"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"

	"reasonix/internal/contract/provider"
	"reasonix/internal/state/store"
)

type fileStampOnDisk struct {
	size, mod int64
	here      bool
}

type blobStamp struct {
	name  string
	stamp fileStampOnDisk
}

func stampFromFileInfo(info os.FileInfo, err error) fileStampOnDisk {
	if err == nil {
		return fileStampOnDisk{size: info.Size(), mod: info.ModTime().UnixNano(), here: true}
	}
	return fileStampOnDisk{}
}

// baselineStamp prints the five paths a save is judged against: the
// checkpoint, the event log, the ledger sidecar, the damage marker, and the
// externalized image blobs directory.
type baselineStamp [5]fileStampOnDisk

func stampBaseline(path string) baselineStamp {
	var out baselineStamp
	for i, name := range []string{path, store.SessionEventLog(path), store.SessionMeta(path), store.SessionEventLogDamaged(path), store.SessionBlobsDir(path)} {
		if info, err := os.Stat(name); err == nil {
			out[i] = fileStampOnDisk{size: info.Size(), mod: info.ModTime().UnixNano(), here: true}
		}
	}
	return out
}

func collectImageBlobStamps(path string, msgs []provider.Message) []blobStamp {
	blobsDir := store.SessionBlobsDir(path)
	if blobsDir == "" {
		return nil
	}
	var seen map[string]struct{}
	var names []string
	for _, m := range msgs {
		for _, url := range m.Images {
			if !isDataURL(url) {
				continue
			}
			key := sessionImageKey(url)
			name, ok := strings.CutPrefix(key, sessionImageBlobScheme)
			if !ok || !sessionImageBlobName.MatchString(name) || filepath.Base(name) != name {
				continue
			}
			if seen == nil {
				seen = make(map[string]struct{})
			}
			if _, dup := seen[name]; dup {
				continue
			}
			seen[name] = struct{}{}
			names = append(names, name)
		}
	}
	if len(names) == 0 {
		return nil
	}
	// Confine blob stats to blobsDir so symlinks or forged names cannot escape it.
	root, err := os.OpenRoot(blobsDir)
	if err != nil {
		out := make([]blobStamp, len(names))
		for i, name := range names {
			out[i] = blobStamp{name: name}
		}
		return out
	}
	defer root.Close()
	out := make([]blobStamp, len(names))
	for i, name := range names {
		info, statErr := root.Stat(name)
		out[i] = blobStamp{name: name, stamp: stampFromFileInfo(info, statErr)}
	}
	return out
}

func blobStampsMatch(path string, blobs []blobStamp) bool {
	if len(blobs) == 0 {
		return true
	}
	root, err := os.OpenRoot(store.SessionBlobsDir(path))
	if err != nil {
		for _, b := range blobs {
			if b.stamp.here {
				return false
			}
		}
		return true
	}
	defer root.Close()
	for _, b := range blobs {
		if !b.stamp.here || !sessionImageBlobName.MatchString(b.name) || filepath.Base(b.name) != b.name {
			return false
		}
		info, statErr := root.Stat(b.name)
		if stampFromFileInfo(info, statErr) != b.stamp {
			return false
		}
	}
	return true
}

// persistedDisk is what this runtime knows about disk right after its own
// completed save: the files' print, how many messages they hold, and the
// serialized SHA-256 prefix state for O(delta) append hashing.
type persistedDisk struct {
	stamp          baselineStamp
	blobs          []blobStamp
	n              int
	version        uint64
	rewriteVersion int
	hashState      []byte
	bytes          int64
	armed          bool
}

// armDiskBaseline records the print of the files this save just wrote. It runs
// under the save locks, so no cooperating writer can land between the write and
// the print.
func (s *Session) armDiskBaseline(path string, digest [sha256.Size]byte, msgs []provider.Message, version uint64, rewriteVersion int, hashState []byte, contentBytes int64) {
	stamp := stampBaseline(path)
	blobs := collectImageBlobStamps(path, msgs)
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.persisted.ok || !s.persisted.saveVerified || s.persisted.path != canonicalSessionSavePath(path) || s.persisted.digest != digest {
		return
	}
	var copiedState []byte
	if len(hashState) > 0 {
		copiedState = append([]byte(nil), hashState...)
	}
	s.persisted.disk = persistedDisk{
		stamp:          stamp,
		blobs:          blobs,
		n:              len(msgs),
		version:        version,
		rewriteVersion: rewriteVersion,
		hashState:      copiedState,
		bytes:          contentBytes,
		armed:          true,
	}
}

// RefreshDiskMetaStamp updates the meta-file slot of an armed disk baseline
// after a listing-only sidecar write when the on-disk meta still proves the
// same revision and content digest this session persisted.
func (s *Session) RefreshDiskMetaStamp(path string) {
	if s == nil || strings.TrimSpace(path) == "" {
		return
	}
	unlock, err := LockSessionMetaPath(path)
	if err != nil {
		return
	}
	defer unlock()
	meta, ok, err := loadBranchMetaRetry(path)
	if err != nil || !ok {
		return
	}
	info, err := os.Stat(store.SessionMeta(path))
	if err != nil {
		return
	}
	metaStamp := stampFromFileInfo(info, nil)
	key := canonicalSessionSavePath(path)
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.persisted.ok || !s.persisted.saveVerified || !s.persisted.revisionKnown || !s.persisted.disk.armed {
		return
	}
	if s.persisted.path != key || s.persisted.revision != meta.Revision || strings.TrimSpace(meta.ContentDigest) != digestString(s.persisted.digest) {
		return
	}
	s.persisted.disk.stamp[2] = metaStamp
}

// diskPrefixLen is how many leading messages the next save must account for to
// use fastSnapshotDecision, or -1 when this runtime has no print to trust.
func (s *Session) diskPrefixLen(path string) int {
	st := s.persistState(path)
	if !st.ok || !st.saveVerified || !st.revisionKnown || !st.disk.armed {
		return -1
	}
	return st.disk.n
}

// fastSnapshotDecision answers checkSnapshotWrite without reading the
// transcript back. The files are exactly as this runtime left them, so disk
// holds the persisted messages, and prefix — the digest of next's first n
// messages, taken in the pass that digested all of it — says whether next still
// begins with them. Anything else falls to the full comparison.
func (s *Session) fastSnapshotDecision(path string, next []provider.Message, prefix [sha256.Size]byte) (snapshotWriteDecision, bool) {
	st := s.persistState(path)
	if !st.ok || !st.saveVerified || !st.revisionKnown || !st.disk.armed {
		return snapshotWriteDecision{}, false
	}
	n := st.disk.n
	if n > len(next) || prefix != st.digest || stampBaseline(path) != st.disk.stamp || !blobStampsMatch(path, st.disk.blobs) {
		return snapshotWriteDecision{}, false
	}
	for i, m := range next {
		if len(m.UnavailableImages) > 0 || (i >= n && len(m.Images) > 0) {
			return snapshotWriteDecision{}, false
		}
	}
	return snapshotWriteDecision{
		revision:   st.revision,
		upToDate:   len(next) == n,
		appendOnly: len(next) > n,
		appendFrom: n,
	}, true
}

// digestSizeAndPrefixFromBaseline computes the transcript digest, encoded size,
// prefix digest, and serialized SHA-256 state. When the session has an armed
// baseline whose prefix is guaranteed append-only (same rewriteVersion and
// exact 1-per-message version delta), it resumes from the saved SHA-256 state
// and encodes only msgs[n:] in O(delta) time.
func (s *Session) digestSizeAndPrefixFromBaseline(ctx context.Context, path string, msgs []provider.Message, version uint64, rewriteVersion int) (digest [sha256.Size]byte, size int64, prefix [sha256.Size]byte, hashState []byte, err error) {
	st := s.persistState(path)
	if st.ok && st.saveVerified && st.revisionKnown && st.disk.armed &&
		st.disk.rewriteVersion == rewriteVersion &&
		len(st.disk.hashState) > 0 &&
		len(msgs) >= st.disk.n &&
		version >= st.disk.version &&
		version-st.disk.version == uint64(len(msgs)-st.disk.n) {
		h := sha256.New()
		if unmarshaler, ok := h.(encoding.BinaryUnmarshaler); ok && unmarshaler.UnmarshalBinary(st.disk.hashState) == nil {
			prefix = st.digest
			w := &countingWriter{w: h, n: st.disk.bytes}
			enc := json.NewEncoder(w)
			var m provider.Message
			for i := st.disk.n; i < len(msgs); i++ {
				if err := ctx.Err(); err != nil {
					return digest, 0, prefix, nil, err
				}
				m = messageForSessionIdentity(msgs[i])
				if err := enc.Encode(&m); err != nil {
					return digest, 0, prefix, nil, err
				}
			}
			if marshaler, ok := h.(encoding.BinaryMarshaler); ok {
				hashState, _ = marshaler.MarshalBinary()
			}
			copy(digest[:], h.Sum(nil))
			return digest, w.n, prefix, hashState, nil
		}
	}
	k := -1
	if st.ok && st.saveVerified && st.revisionKnown && st.disk.armed {
		k = st.disk.n
	}
	return digestSizeAndPrefixWithState(ctx, msgs, k)
}

// digestSizeAndPrefix is digestAndSizeSessionMessagesContext that also reports
// the digest of the first k messages, accumulated in the same pass. k < 0 asks
// for none.
func digestSizeAndPrefix(ctx context.Context, msgs []provider.Message, k int) (digest [sha256.Size]byte, size int64, prefix [sha256.Size]byte, err error) {
	digest, size, prefix, _, err = digestSizeAndPrefixWithState(ctx, msgs, k)
	return digest, size, prefix, err
}

func digestSizeAndPrefixWithState(ctx context.Context, msgs []provider.Message, k int) (digest [sha256.Size]byte, size int64, prefix [sha256.Size]byte, hashState []byte, err error) {
	h := sha256.New()
	if k == 0 {
		copy(prefix[:], h.Sum(nil))
	}
	w := &countingWriter{w: h}
	enc := json.NewEncoder(w)
	var m provider.Message
	for i := range msgs {
		if err := ctx.Err(); err != nil {
			return digest, 0, prefix, nil, err
		}
		m = messageForSessionIdentity(msgs[i])
		if err := enc.Encode(&m); err != nil {
			return digest, 0, prefix, nil, err
		}
		if i+1 == k {
			copy(prefix[:], h.Sum(nil))
		}
	}
	if marshaler, ok := h.(encoding.BinaryMarshaler); ok {
		hashState, _ = marshaler.MarshalBinary()
	}
	copy(digest[:], h.Sum(nil))
	return digest, w.n, prefix, hashState, nil
}

// countingWriter lets the encoder write each message and its newline straight
// into the hash, so the digest holds no per-message copy of the encoding.
type countingWriter struct {
	w io.Writer
	n int64
}

func (c *countingWriter) Write(p []byte) (int, error) {
	c.n += int64(len(p))
	return c.w.Write(p)
}

// snapshotDecision is checkSnapshotWrite, answered from the print when the
// files are as this runtime left them.
func (s *Session) snapshotDecision(path string, msgs []provider.Message, digest, prefix [sha256.Size]byte, version uint64, ownedRewrite bool) (snapshotWriteDecision, error) {
	if decision, ok := s.fastSnapshotDecision(path, msgs, prefix); ok {
		return decision, nil
	}
	return s.checkSnapshotWrite(path, msgs, digest, version, ownedRewrite)
}

// loadAgreesWithLedger reports that what a load read is the transcript the
// ledger describes, with nothing waiting to be repaired. Such a baseline is as
// good as a save's: a snapshot of the session while it is unchanged has nothing
// to write. A ledger that disagrees is what an interrupted save leaves, and the
// first save after the load has to run in full to heal it.
func loadAgreesWithLedger(s *Session, ledgerPresent bool, meta BranchMeta, digest [sha256.Size]byte) bool {
	return ledgerPresent && !s.normalizedDirty && !s.eventLogDamaged &&
		strings.TrimSpace(meta.ContentDigest) == digestString(digest)
}

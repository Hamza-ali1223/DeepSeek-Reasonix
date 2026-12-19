package sessionstore

import (
	"crypto/sha256"
	"log/slog"

	"reasonix/internal/contract/provider"
)

func (s *Session) markPersistedWithListing(path string, digest [sha256.Size]byte, version uint64, revision int64, rewriteVersion int, msgs []provider.Message) {
	s.markPersistedWithListingAndState(path, digest, version, revision, rewriteVersion, msgs, nil, 0)
}

func (s *Session) markPersistedWithListingAndState(path string, digest [sha256.Size]byte, version uint64, revision int64, rewriteVersion int, msgs []provider.Message, hashState []byte, contentBytes int64) {
	s.markPersisted(path, digest, version, revision, rewriteVersion)
	persistSessionListingProjection(path, msgs)
	s.armDiskBaseline(path, digest, msgs, version, rewriteVersion, hashState, contentBytes)
}

func (s *Session) markPersistedWithBaseline(path string, digest [sha256.Size]byte, version uint64, revision int64, rewriteVersion int, msgs []provider.Message, hashState []byte, contentBytes int64) {
	s.markPersisted(path, digest, version, revision, rewriteVersion)
	s.armDiskBaseline(path, digest, msgs, version, rewriteVersion, hashState, contentBytes)
}

func recordSessionContentRevisionWithListing(path string, digest [sha256.Size]byte, baseRevision int64, msgs []provider.Message) (int64, error) {
	preview, turns := SessionPreviewFromMessages(msgs)
	return recordSessionContentRevisionOpt(path, digest, baseRevision, true, preview, turns)
}

func recordSessionContentRevisionOpt(path string, digest [sha256.Size]byte, baseRevision int64, withListing bool, preview string, turns int) (int64, error) {
	// Hold the ledger lock across read, increment, and write so another writer
	// cannot replace the sidecar between read-back and commit.
	unlock, err := LockSessionMetaPath(path)
	if err != nil {
		return 0, err
	}
	defer unlock()

	meta, ok, err := loadBranchMetaRetry(path)
	if err != nil {
		// Fail instead of rebuilding from a bad read; the transcript bytes are
		// already durable and a later save heals the ledger via ledgerStale.
		return 0, err
	}
	var persisted *BranchMeta
	if ok {
		read := meta
		persisted = &read
	} else {
		meta = BranchMeta{ID: BranchID(path)}
	}
	if meta.Revision < baseRevision {
		meta.Revision = baseRevision
	}
	meta.Revision++
	meta.ContentDigest = digestString(digest)
	meta.WriterID = SessionWriterID()
	if withListing {
		meta.Preview = preview
		meta.Turns = turns
		meta.SchemaVersion = BranchMetaCountsVersion
	}
	if err := saveBranchMetaAfter(path, meta, false, persisted); err != nil {
		return 0, err
	}
	return meta.Revision, nil
}

func persistSessionListingProjection(path string, msgs []provider.Message) {
	preview, turns := SessionPreviewFromMessages(msgs)
	if err := UpdateBranchMeta(path, false, func(meta *BranchMeta) error {
		meta.Preview = preview
		meta.Turns = turns
		meta.SchemaVersion = BranchMetaCountsVersion
		return nil
	}); err != nil {
		// JSONL/event log already committed. Listing metadata is a repairable
		// projection and must never turn a successful transcript save into an
		// application error.
		slog.Warn("session: listing metadata update deferred", "path", path, "err", err)
	}
}

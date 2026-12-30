package sessionstore

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"time"

	"reasonix/internal/base/fileutil"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/store"
)

// PlanContractSchemaCurrent is the current on-disk plan-contract sidecar schema.
const PlanContractSchemaCurrent = 1

// ErrPlanContractSchemaUnsupported marks a plan-contract sidecar written by a
// newer release whose schema this build cannot interpret.
var ErrPlanContractSchemaUnsupported = errors.New("unsupported plan contract schema")

// PlanContractState is the host-owned sidecar payload for an active PlanContract.
// Host-assigned fields (ID, Revision, ApprovedByUser) live in this envelope so
// plancontract.Plan keeps json:"-" on them and submit_plan cannot forge them.
type PlanContractState struct {
	SchemaVersion     int             `json:"schema_version"`
	Plan              json.RawMessage `json:"plan"`
	ID                string          `json:"id,omitempty"`
	Revision          int             `json:"revision,omitempty"`
	ApprovedByUser    bool            `json:"approved_by_user,omitempty"`
	CoveredCount      int             `json:"covered_count,omitempty"`
	CoveredPrefixHash string          `json:"covered_prefix_hash,omitempty"`
	UpdatedAt         time.Time       `json:"updated_at"`
}

// PlanContractPath returns the plan-contract sidecar path for a transcript.
func PlanContractPath(sessionPath string) string {
	return store.SessionPlanContract(sessionPath)
}

// LoadPlanContract reads the plan-contract sidecar. Missing files return
// ok=false with nil error so legacy sessions load cleanly.
func LoadPlanContract(sessionPath string) (PlanContractState, bool, error) {
	path := PlanContractPath(sessionPath)
	if path == "" {
		return PlanContractState{}, false, nil
	}
	b, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return PlanContractState{}, false, nil
		}
		return PlanContractState{}, false, err
	}
	var st PlanContractState
	if err := json.Unmarshal(b, &st); err != nil {
		return PlanContractState{}, false, fmt.Errorf("decode plan contract %s: %w", path, err)
	}
	switch st.SchemaVersion {
	case 0:
		st.SchemaVersion = PlanContractSchemaCurrent
	case PlanContractSchemaCurrent:
	default:
		return PlanContractState{}, false, fmt.Errorf("plan contract %s: %w version %d", path, ErrPlanContractSchemaUnsupported, st.SchemaVersion)
	}
	return st, true, nil
}

// SavePlanContract publishes the sidecar under this session's write authority.
func (s *Session) SavePlanContract(sessionPath string, st PlanContractState) error {
	if s != nil {
		releaseAuth, err := s.requireWriteAuthorityForSave(sessionPath)
		if err != nil {
			return err
		}
		defer releaseAuth()
	}
	return SavePlanContract(sessionPath, st)
}

// SavePlanContract atomically writes the plan-contract sidecar without touching
// the session transcript.
func SavePlanContract(sessionPath string, st PlanContractState) error {
	path := PlanContractPath(sessionPath)
	if path == "" {
		return fmt.Errorf("empty session path")
	}
	st.SchemaVersion = PlanContractSchemaCurrent
	if st.UpdatedAt.IsZero() {
		st.UpdatedAt = time.Now().UTC()
	}
	b, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	b = append(b, '\n')
	return fileutil.AtomicWriteFileStrict(path, b, 0o644)
}

// RemovePlanContract deletes the sidecar under this session's write authority.
func (s *Session) RemovePlanContract(sessionPath string) error {
	if s != nil {
		releaseAuth, err := s.requireWriteAuthorityForSave(sessionPath)
		if err != nil {
			return err
		}
		defer releaseAuth()
	}
	return RemovePlanContract(sessionPath)
}

// RemovePlanContract removes the plan-contract sidecar if present.
func RemovePlanContract(sessionPath string) error {
	path := PlanContractPath(sessionPath)
	if path == "" {
		return nil
	}
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

// PlanContractMatchesTranscript reports whether msgs still contains the
// transcript prefix at which st was established. Unanchored or empty-hash
// records fail closed so a zero-count sidecar cannot match arbitrary chats.
func PlanContractMatchesTranscript(st PlanContractState, msgs []provider.Message) bool {
	if st.CoveredCount <= 0 || st.CoveredPrefixHash == "" || st.CoveredCount > len(msgs) {
		return false
	}
	return CoveredPrefixHash(msgs, st.CoveredCount) == st.CoveredPrefixHash
}

// InheritPlanContract copies sourcePath's active plan-contract sidecar onto
// targetPath only when targetPath's messages still cover its anchor prefix.
func InheritPlanContract(sourcePath, targetPath string, msgs []provider.Message) bool {
	if _, ok, err := LoadPlanContract(targetPath); err == nil && ok {
		return true
	}
	st, ok, err := LoadPlanContract(sourcePath)
	if err != nil || !ok {
		return false
	}
	if !PlanContractMatchesTranscript(st, msgs) {
		return false
	}
	if err := SavePlanContract(targetPath, st); err != nil {
		slog.Warn("session: plan contract not inherited", "path", targetPath, "err", err)
		return false
	}
	return true
}

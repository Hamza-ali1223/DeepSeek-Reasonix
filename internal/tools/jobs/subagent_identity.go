package jobs

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"time"
)

const SubagentJobPrefix = "reasonix.subagent.job."

// SubagentJobID correlates one execution with its controlling job. Resuming a
// child retains its Ref, but every invocation receives a fresh job identity.
func SubagentJobID(ref string) string {
	nonce := make([]byte, 16)
	if _, err := rand.Read(nonce); err != nil {
		digest := sha256.Sum256(fmt.Appendf(nil, "%s\x00%d", ref, time.Now().UnixNano()))
		copy(nonce, digest[:])
	}
	digest := sha256.Sum256(append([]byte(ref+"\x00"), nonce...))
	return SubagentJobPrefix + hex.EncodeToString(digest[:16])
}

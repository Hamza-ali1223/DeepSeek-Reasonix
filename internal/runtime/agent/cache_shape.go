package agent

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"sync"

	"reasonix/internal/base/tokencount"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
)

// PrefixShape hashes the portions of the request prefix that influence
// provider-side prompt-cache reuse. Comparing snapshots across turns
// lets us explain *why* a cache miss happened.
type PrefixShape struct {
	SystemHash        string
	ToolsHash         string
	PrefixHash        string
	LogRewriteVersion int
	ToolSchemaTokens  int
	BodyChain         []string `json:"-"` // per-request, not prefix state; see BodyChain
}

// CacheDiagnostics is a type alias for event.CacheDiagnostics so the agent
// can construct and compare diagnostics without importing event itself in
// every call site, while still assigning to event.Event.CacheDiagnostics.
type CacheDiagnostics = event.CacheDiagnostics

func shortHash(v any) string {
	b, _ := json.Marshal(v)
	h := sha256.Sum256(b)
	return fmt.Sprintf("%x", h[:8])
}

type captureShapeEntry struct {
	systemHash [sha256.Size]byte
	schemas    []provider.ToolSchema
	shape      PrefixShape
}

const maxCaptureShapeCache = 4

var (
	captureShapeMu    sync.Mutex
	captureShapeCache []captureShapeEntry
)

func toolSchemasEqual(a, b []provider.ToolSchema) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].Name != b[i].Name || a[i].Description != b[i].Description || string(a[i].Parameters) != string(b[i].Parameters) {
			return false
		}
	}
	return true
}

func cloneToolSchemas(schemas []provider.ToolSchema) []provider.ToolSchema {
	out := make([]provider.ToolSchema, len(schemas))
	for i, s := range schemas {
		out[i] = provider.ToolSchema{
			Name:        s.Name,
			Description: s.Description,
			Parameters:  append(json.RawMessage(nil), s.Parameters...),
		}
	}
	return out
}

// CaptureShape takes a snapshot of the current prefix state.
func CaptureShape(systemPrompt string, schemas []provider.ToolSchema, rewriteVersion int) PrefixShape {
	sysSum := sha256.Sum256([]byte(systemPrompt))
	captureShapeMu.Lock()
	for i := range captureShapeCache {
		if captureShapeCache[i].systemHash == sysSum && toolSchemasEqual(captureShapeCache[i].schemas, schemas) {
			cached := captureShapeCache[i].shape
			captureShapeMu.Unlock()
			cached.LogRewriteVersion = rewriteVersion
			return cached
		}
	}
	captureShapeMu.Unlock()

	cloned := cloneToolSchemas(schemas)
	toolsJSON := NormalizedToolSchemas(cloned)
	shape := PrefixShape{
		SystemHash: shortHash(systemPrompt),
		ToolsHash:  shortHash(string(toolsJSON)),
		PrefixHash: shortHash(map[string]any{
			"system": systemPrompt,
			"tools":  string(toolsJSON),
		}),
		LogRewriteVersion: rewriteVersion,
		ToolSchemaTokens:  tokencount.Text(string(toolsJSON)),
	}
	captureShapeMu.Lock()
	if len(captureShapeCache) >= maxCaptureShapeCache {
		copy(captureShapeCache, captureShapeCache[1:])
		captureShapeCache[len(captureShapeCache)-1] = captureShapeEntry{
			systemHash: sysSum,
			schemas:    cloned,
			shape:      shape,
		}
	} else {
		captureShapeCache = append(captureShapeCache, captureShapeEntry{
			systemHash: sysSum,
			schemas:    cloned,
			shape:      shape,
		})
	}
	captureShapeMu.Unlock()
	return shape
}

// NormalizedToolSchemas returns the exact JSON ToolsHash covers, so a recorder
// can persist the schema set a run sampled against and a reader can recompute
// the hash from it rather than trusting a second serialization.
func NormalizedToolSchemas(schemas []provider.ToolSchema) []byte {
	b, _ := json.Marshal(NormalizeToolSchemas(schemas))
	return b
}

func NormalizeToolSchemas(schemas []provider.ToolSchema) []provider.ToolSchema {
	out := make([]provider.ToolSchema, len(schemas))
	copy(out, schemas)
	sort.Slice(out, func(i, j int) bool {
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		if out[i].Description != out[j].Description {
			return out[i].Description < out[j].Description
		}
		return string(out[i].Parameters) < string(out[j].Parameters)
	})
	return out
}

// bodyChainCache memoizes the cumulative BodyChain across consecutive requests.
// Prefix entries whose Message values are deeply identical reuse their prior
// hashes without re-marshaling or re-hashing; any change (including extension
// rewrites or compaction) recomputes from the first differing index onward.
type bodyChainCache struct {
	mu    sync.Mutex
	msgs  []provider.Message
	chain []string
}

func (c *bodyChainCache) Compute(msgs []provider.Message) []string {
	n := 0
	for n < len(msgs) && !msgs[n].Derived {
		n++
	}
	if n == 0 {
		c.mu.Lock()
		c.msgs = nil
		c.chain = nil
		c.mu.Unlock()
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	matched := 0
	limit := min(n, len(c.msgs), len(c.chain))
	for matched < limit && reflect.DeepEqual(c.msgs[matched], msgs[matched]) {
		matched++
	}
	chain := make([]string, n)
	copy(chain, c.chain[:matched])
	acc := ""
	if matched > 0 {
		acc = chain[matched-1]
	}
	for i := matched; i < n; i++ {
		acc = shortHash([2]string{acc, string(mustMarshal(msgs[i]))})
		chain[i] = acc
	}
	stored := make([]provider.Message, n)
	copy(stored, c.msgs[:matched])
	for i := matched; i < n; i++ {
		stored[i] = cloneMessageForBodyChain(msgs[i])
	}
	c.msgs = stored
	c.chain = chain
	out := make([]string, n)
	copy(out, chain)
	return out
}

func (c *bodyChainCache) reset() {
	c.mu.Lock()
	c.msgs = nil
	c.chain = nil
	c.mu.Unlock()
}

func cloneMessageForBodyChain(m provider.Message) provider.Message {
	if len(m.ToolCalls) > 0 {
		m.ToolCalls = append([]provider.ToolCall(nil), m.ToolCalls...)
	}
	if len(m.Images) > 0 {
		m.Images = append([]string(nil), m.Images...)
	}
	if len(m.UnavailableImages) > 0 {
		m.UnavailableImages = append([]provider.UnavailableImage(nil), m.UnavailableImages...)
	}
	if len(m.DecisionReceipts) > 0 {
		receipts := make([]*provider.DecisionReceipt, len(m.DecisionReceipts))
		for i, r := range m.DecisionReceipts {
			if r != nil {
				cp := *r
				receipts[i] = &cp
			}
		}
		m.DecisionReceipts = receipts
	}
	if len(m.ResponsesItems) > 0 {
		items := make([]json.RawMessage, len(m.ResponsesItems))
		for i, item := range m.ResponsesItems {
			items[i] = append(json.RawMessage(nil), item...)
		}
		m.ResponsesItems = items
	}
	return m
}

// BodyChain hashes msgs cumulatively, one entry per message, so two requests
// compare at the length of the shorter and a rewrite in the carried region
// moves every entry after it. Without it a miss on an unchanged prefix has no
// attribution. It stops at the host's derived tail: those bytes are
// re-projected per request and are not what the next one carries.
func BodyChain(msgs []provider.Message) []string {
	var chain []string
	acc := ""
	for _, m := range msgs {
		if m.Derived {
			break
		}
		acc = shortHash([2]string{acc, string(mustMarshal(m))})
		chain = append(chain, acc)
	}
	return chain
}

func mustMarshal(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// compareBody reports what the two chains say about the region both requests
// sent. carried is the length they share; changed is whether the older one's
// bytes survived into the newer.
func compareBody(prev, cur []string) (carried int, changed bool, hash string) {
	carried = min(len(prev), len(cur))
	if carried == 0 {
		return 0, false, ""
	}
	hash = cur[carried-1]
	return carried, prev[carried-1] != hash, hash
}

// CompareShape returns diagnostics describing what changed between two shapes.
// contentReasons is the set of provider-visible rewrite reasons (e.g.
// "compact_auto", "snip", "rewind_truncate") drained from the Session since
// prev was captured — see Session.DrainContentRewriteReasons. It is the sole
// source of rewrite-caused reasons: a bare LogRewriteVersion change with no
// drained reason means only local-only metadata was touched (a decision
// receipt, tool-call preview/resolution, or an Edited-message replace), which
// never reaches the provider and so must not be reported as a cache change.
func CompareShape(prev, cur PrefixShape, usage *provider.Usage, contentReasons []string) CacheDiagnostics {
	reasons := []string{}
	if prev.SystemHash != "" && prev.SystemHash != cur.SystemHash {
		reasons = append(reasons, "system")
	}
	if prev.ToolsHash != "" && prev.ToolsHash != cur.ToolsHash {
		reasons = append(reasons, "tools")
	}
	reasons = append(reasons, contentReasons...)
	// A rewrite the session declared is already named. One it did not declare is
	// the case this observation exists for, so only that mints an identity.
	carried, bodyChanged, bodyHash := compareBody(prev.BodyChain, cur.BodyChain)
	if bodyChanged && len(contentReasons) == 0 {
		reasons = append(reasons, "body_unreported")
	}
	var miss, hit int
	if usage != nil {
		miss = usage.CacheMissTokens
		hit = usage.CacheHitTokens
	}
	return CacheDiagnostics{
		PrefixHash:          cur.PrefixHash,
		PrefixChanged:       len(reasons) > 0,
		PrefixChangeReasons: reasons,
		SystemHash:          cur.SystemHash,
		ToolsHash:           cur.ToolsHash,
		LogRewriteVersion:   cur.LogRewriteVersion,
		ToolSchemaTokens:    cur.ToolSchemaTokens,
		CacheMissTokens:     miss,
		CacheHitTokens:      hit,
		CarriedMessages:     carried,
		BodyChanged:         bodyChanged,
		BodyHash:            bodyHash,
	}
}

// ToolSchemaCost is a per-tool token cost estimate for diagnostic display.
type ToolSchemaCost struct {
	Name   string
	Tokens int
}

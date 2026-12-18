package anthropic

import "strings"

// durableCacheTracker records the latest cacheable durable block overall and
// the last cacheable durable block from the previous distinct message turn.
type durableCacheTracker struct {
	prevMsg, prevBlock int
	lastMsg, lastBlock int
}

func newDurableCacheTracker() durableCacheTracker {
	return durableCacheTracker{prevMsg: -1, lastMsg: -1}
}

func (t *durableCacheTracker) record(msgIdx, blockIdx int, b contentBlock) {
	if !isCacheableBlock(b) {
		return
	}
	if t.lastMsg >= 0 && t.lastMsg != msgIdx {
		t.prevMsg, t.prevBlock = t.lastMsg, t.lastBlock
	}
	t.lastMsg, t.lastBlock = msgIdx, blockIdx
}

func (t durableCacheTracker) apply(system []textBlock, tools []anthTool, msgs []anthMessage) {
	if n := len(system); n > 0 {
		system[n-1].CacheControl = ephemeral()
	} else if n := len(tools); n > 0 {
		tools[n-1].CacheControl = ephemeral()
	}
	if t.prevMsg >= 0 {
		msgs[t.prevMsg].Content[t.prevBlock].CacheControl = ephemeral()
	}
	if t.lastMsg >= 0 {
		msgs[t.lastMsg].Content[t.lastBlock].CacheControl = ephemeral()
	}
}

// isCacheableBlock reports whether Anthropic accepts cache_control on b.
// Thinking blocks and empty/whitespace-only text blocks are rejected with 400.
func isCacheableBlock(b contentBlock) bool {
	switch b.Type {
	case "thinking", "redacted_thinking":
		return false
	case "text":
		return strings.TrimSpace(b.Text) != ""
	default:
		return true
	}
}

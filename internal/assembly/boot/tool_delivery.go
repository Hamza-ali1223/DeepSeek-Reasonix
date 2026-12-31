package boot

import (
	"crypto/sha256"
	"slices"
	"strings"
	"sync"

	"reasonix/internal/base/tokencount"
	"reasonix/internal/contract/ablation"
	"reasonix/internal/contract/tool"
	"reasonix/internal/contract/tooldelivery"
	"reasonix/internal/ext/plugin"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/runtime/coordinator"
	"reasonix/internal/tools/advisor"
	"reasonix/internal/tools/builtin"
	"reasonix/internal/tools/script"
)

// ToolSurfaceSpec captures the boot-resolved constraints governing which tools
// are eligible for the provider-visible schema under Minimal and Full delivery.
type ToolSurfaceSpec struct {
	GoalTurnsUnreachable bool
	Ablation             ablation.Set
	// PinnedMCP are always-load MCP servers known at boot; on-demand, uncached,
	// or unauthorized MCP servers stay behind use_capability in both modes.
	PinnedMCP map[string]bool
}

// ToolSurfaceEstimate reports the Turn-1 setup token cost (System + Tools) and
// visible tool count for a delivery mode.
type ToolSurfaceEstimate struct {
	Mode        tooldelivery.Mode
	TotalTokens int
	ToolTokens  int
	ToolCount   int
}

func computeUnreachableTools(spec ToolSurfaceSpec) map[string]bool {
	unreachable := map[string]bool{}
	if spec.GoalTurnsUnreachable {
		for _, name := range GoalOnlyToolNames() {
			unreachable[name] = true
		}
	}
	if spec.Ablation.Off(ablation.Evidence) {
		for _, name := range EvidenceToolNames() {
			unreachable[name] = true
		}
	}
	return unreachable
}

func computeMinimalToolSurface(reg *tool.Registry, spec ToolSurfaceSpec) []string {
	unreachable := computeUnreachableTools(spec)
	allow := make([]string, 0, 16)
	for _, name := range UnifiedProviderToolNames() {
		if unreachable[name] {
			continue
		}
		if _, ok := reg.Get(name); ok {
			allow = append(allow, name)
		}
	}
	// The browser tools stay out of the minimal schema: use_capability's
	// description indexes them, and a model that sees a browser but not
	// web_fetch opens a page to read a JSON endpoint.
	for _, name := range ComputerToolNames() {
		if t, ok := reg.Get(name); ok && builtin.ComputerBound(t) {
			allow = append(allow, name)
		}
	}
	for _, name := range []string{advisor.Name, script.Name, coordinator.ConsultationToolName, "list_peers", "send_peer_message", "dispatch_to_project", "open_projects", "view_image", plugin.ResourceReadToolName} {
		if _, ok := reg.Get(name); ok {
			allow = append(allow, name)
		}
	}
	allow = append(allow, alwaysLoadedMCPTools(reg, spec.PinnedMCP)...)
	if len(allow) == 0 {
		if _, ok := reg.Get("use_capability"); ok {
			allow = []string{"use_capability"}
		}
	}
	return allow
}

func computeFullToolSurface(reg *tool.Registry, spec ToolSurfaceSpec) []string {
	unreachable := computeUnreachableTools(spec)
	computerSet := map[string]bool{}
	for _, name := range ComputerToolNames() {
		computerSet[name] = true
	}
	mcpByCallable := map[string]tool.MCPBinding{}
	for _, b := range reg.MCPBindings() {
		mcpByCallable[b.CallableName] = b
	}

	allNames := reg.Names()
	allow := make([]string, 0, len(allNames))
	for _, name := range allNames {
		if unreachable[name] {
			continue
		}
		t, ok := reg.Get(name)
		if !ok {
			continue
		}
		if computerSet[name] {
			if builtin.ComputerBound(t) {
				allow = append(allow, name)
			}
			continue
		}
		if b, isMCP := mcpByCallable[name]; isMCP {
			if spec.PinnedMCP[b.Server] && tool.IsMCPServerAuthorized(t) {
				allow = append(allow, name)
			}
			continue
		}
		if meta, ok := t.(tool.MCPMetadata); ok {
			if spec.PinnedMCP[meta.MCPServerName()] && tool.IsMCPServerAuthorized(t) {
				allow = append(allow, name)
			}
			continue
		}
		if auth, ok := t.(tool.MCPServerAuthorization); ok && !auth.MCPServerAuthorized() {
			continue
		}
		allow = append(allow, name)
	}
	slices.Sort(allow)
	allow = slices.Compact(allow)
	if len(allow) == 0 {
		if _, ok := reg.Get("use_capability"); ok {
			allow = []string{"use_capability"}
		}
	}
	return allow
}

// ComputeProviderToolSurface returns the explicit, deterministic allowlist for
// mode without mutating reg. Never returns nil so authorization, ablation, and
// unbound-computer gates are always enforced.
func ComputeProviderToolSurface(reg *tool.Registry, mode tooldelivery.Mode, spec ToolSurfaceSpec) []string {
	if reg == nil {
		return nil
	}
	if tooldelivery.Normalize(string(mode)) == tooldelivery.Full {
		return computeFullToolSurface(reg, spec)
	}
	return computeMinimalToolSurface(reg, spec)
}

// ApplyProviderToolSurface installs the explicit provider-visible allowlist for
// mode on reg. Full mode always passes an explicit allowlist rather than nil so
// unauthorized or uncached MCP tools and unreachable host tools never leak.
func ApplyProviderToolSurface(reg *tool.Registry, mode tooldelivery.Mode, spec ToolSurfaceSpec) {
	if reg == nil {
		return
	}
	// recall keeps its read half, so the arm swaps the tool rather than hiding
	// it: an address the fold index still carries stays readable either way.
	if spec.Ablation.Off(ablation.RecallSearch) {
		reg.Add(builtin.RecallWithoutSearch())
	}
	allow := ComputeProviderToolSurface(reg, mode, spec)
	reg.SetProviderVisibleTools(allow)
}

type surfaceEstimateKey struct {
	reg                  *tool.Registry
	schemaRev            uint64
	systemHash           [sha256.Size]byte
	mode                 tooldelivery.Mode
	goalTurnsUnreachable bool
	evidenceOff          bool
	pinnedKey            string
}

var (
	surfaceEstimateMu    sync.Mutex
	surfaceEstimateCache = make(map[surfaceEstimateKey]ToolSurfaceEstimate, 8)
)

func pinnedMCPKey(pinned map[string]bool) string {
	if len(pinned) == 0 {
		return ""
	}
	names := make([]string, 0, len(pinned))
	for k, ok := range pinned {
		if ok {
			names = append(names, k)
		}
	}
	slices.Sort(names)
	return strings.Join(names, "\x00")
}

// EstimateProviderSurfaceTokens computes the Turn-1 System + Tools token count
// and visible tool count for mode without mutating reg.
func EstimateProviderSurfaceTokens(reg *tool.Registry, systemPrompt string, mode tooldelivery.Mode, spec ToolSurfaceSpec) ToolSurfaceEstimate {
	norm := tooldelivery.Normalize(string(mode))
	if reg == nil {
		sys := tokencount.Text(systemPrompt)
		return ToolSurfaceEstimate{Mode: norm, TotalTokens: sys}
	}
	key := surfaceEstimateKey{
		reg:                  reg,
		schemaRev:            reg.SchemaRevision(),
		systemHash:           sha256.Sum256([]byte(systemPrompt)),
		mode:                 norm,
		goalTurnsUnreachable: spec.GoalTurnsUnreachable,
		evidenceOff:          spec.Ablation.Off(ablation.Evidence),
		pinnedKey:            pinnedMCPKey(spec.PinnedMCP),
	}
	surfaceEstimateMu.Lock()
	if cached, ok := surfaceEstimateCache[key]; ok {
		surfaceEstimateMu.Unlock()
		return cached
	}
	surfaceEstimateMu.Unlock()

	allow := ComputeProviderToolSurface(reg, norm, spec)
	schemas := reg.SchemasFor(allow)
	toolsJSON := agent.NormalizedToolSchemas(schemas)
	toolTokens := tokencount.Text(string(toolsJSON))
	sysTokens := tokencount.Text(systemPrompt)
	est := ToolSurfaceEstimate{
		Mode:        norm,
		TotalTokens: sysTokens + toolTokens,
		ToolTokens:  toolTokens,
		ToolCount:   len(schemas),
	}
	if reg.SchemaRevision() == key.schemaRev {
		surfaceEstimateMu.Lock()
		if len(surfaceEstimateCache) >= 32 {
			clear(surfaceEstimateCache)
		}
		surfaceEstimateCache[key] = est
		surfaceEstimateMu.Unlock()
	}
	return est
}

package tool

import (
	"encoding/json"
	"slices"
	"strings"

	"reasonix/internal/contract/provider"
)

// SurfaceAwareDescription is implemented by tools whose provider-facing
// description depends on which tools are visible in a given surface (such as
// use_capability's deferred-tool index). SchemasFor calls it off-lock with the
// hypothetical visible set so token estimates accurately reflect the target
// mode without reading live provider visibility.
type SurfaceAwareDescription interface {
	DescriptionForSurface(visible map[string]bool) string
}

// SchemasFor exports tool definitions for a hypothetical provider-visible
// allowlist without mutating the registry or bumping SchemaRevision.
func (r *Registry) SchemasFor(allow []string) []provider.ToolSchema {
	if r == nil {
		return nil
	}
	visible := make(map[string]bool, len(allow))
	for _, name := range allow {
		name = strings.TrimSpace(name)
		if name != "" {
			visible[name] = true
		}
	}
	type entry struct {
		name   string
		tool   Tool
		params json.RawMessage
	}
	r.mu.RLock()
	entries := make([]entry, 0, len(visible))
	for _, name := range r.order {
		if !visible[name] {
			continue
		}
		t := r.tools[name]
		if t == nil {
			continue
		}
		entries = append(entries, entry{
			name:   name,
			tool:   t,
			params: r.canon[name],
		})
	}
	r.mu.RUnlock()

	slices.SortFunc(entries, func(a, b entry) int { return strings.Compare(a.name, b.name) })

	out := make([]provider.ToolSchema, 0, len(entries))
	for _, e := range entries {
		var desc string
		if sa, ok := e.tool.(SurfaceAwareDescription); ok {
			desc = sa.DescriptionForSurface(visible)
		} else {
			desc = e.tool.Description()
		}
		out = append(out, provider.ToolSchema{
			Name:        e.tool.Name(),
			Description: desc,
			Parameters:  e.params,
		})
	}
	return out
}

package control

import "reasonix/internal/contract/tool"

// approvalScope is what approving a call to name authorizes beyond the call,
// as the tool declares it; see tool.ApprovalScoper.
func (c *Controller) approvalScope(name string) string {
	reg := c.mcp.registry()
	if reg == nil {
		return ""
	}
	t, ok := reg.Get(name)
	if !ok {
		return ""
	}
	return tool.ApprovalScopeOf(t)
}

// keepsOwnGrants reports a card whose answer is recorded elsewhere, so one yes
// cannot stand in for the next card of the same tool.
func keepsOwnGrants(tool string) bool {
	return tool == SettingApprovalTool || tool == SettingElevatedApprovalTool
}

package usageidentity

import "encoding/json"

// ReadCodexCooldownIdentity reads only explicit workspace/member evidence.
// Legacy quota metadata can share the column without carrying either field.
func ReadCodexCooldownIdentity(raw, snapshot string) (workspace, member string, present, valid bool) {
	var fields map[string]json.RawMessage
	if json.Unmarshal([]byte(raw), &fields) != nil {
		return "", "", false, true
	}
	workspaceRaw, workspacePresent := fields["workspace"]
	memberRaw, memberPresent := fields["member"]
	if !workspacePresent && !memberPresent {
		return "", "", false, true
	}
	if json.Unmarshal(workspaceRaw, &workspace) != nil || json.Unmarshal(memberRaw, &member) != nil {
		return "", "", true, false
	}
	workspace, workspaceOK := NormalizeCodexWorkspaceSnapshot(workspace)
	member, memberOK := NormalizeCodexMemberSnapshot(member)
	if !workspaceOK || !memberOK {
		return "", "", true, false
	}
	if stored, ok := NormalizeCodexMemberSnapshot(snapshot); ok && stored != member {
		return "", "", true, false
	}
	return workspace, member, true, true
}

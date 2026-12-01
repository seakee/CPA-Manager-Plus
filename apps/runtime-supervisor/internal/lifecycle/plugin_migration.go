package lifecycle

import (
	"bytes"
	"errors"
	"io"
	"path/filepath"
	"reflect"

	"gopkg.in/yaml.v3"
)

const (
	// maxGatewayWalkDepth matches cpamp-launcher/prepare.go's repairGatewayTreeNoFollowFD
	// depth cap counted from <runtimeRoot>/gateway (gateway=0, gateway/plugins=1).
	maxGatewayWalkDepth         = 16
	maxDestinationConfigBytes   = 4 << 20
	maxSlotStateReadBytes       = 256 << 10
	pluginShadowDirectoryName   = ".shadow"
	legacyPluginMigrationPrefix = ".plugin-migrate-"
)

// pluginDir returns the canonical child-owned plugin directory (<gatewayDir>/plugins).
// Its parent (<gatewayDir>) is child-owned (0700 cpamp-cpa) and matches CPA's
// working directory, so both CPA 8.0.x (cwd/data) and CPA 8.1.x
// (dirname(plugins.dir)/data) converge on <gatewayDir>/data without split-brain
// and without granting CPA write access to /runtime/supervisor.
func (d *destination) pluginDir() string {
	return filepath.Join(filepath.Dir(d.gatewayAuth), "plugins")
}

// legacyPluginDir returns the pre-relocation sibling plugin path
// (<supervisorRoot>/plugins) staged by earlier releases.
func (d *destination) legacyPluginDir() string {
	return filepath.Join(filepath.Dir(d.root), "plugins")
}

// effectiveConfigPluginDir decodes raw YAML/JSON into an effective map and
// returns plugins.dir (if present as a string).
func effectiveConfigPluginDir(raw []byte) (string, bool, error) {
	if len(raw) == 0 || len(raw) > maxDestinationConfigBytes {
		return "", false, ErrPersistenceUnavailable
	}
	var doc map[string]any
	if err := yaml.Unmarshal(raw, &doc); err != nil || doc == nil {
		return "", false, ErrPersistenceUnavailable
	}
	pluginsRaw, exists := doc["plugins"]
	if !exists || pluginsRaw == nil {
		return "", false, nil
	}
	pluginsMap, ok := pluginsRaw.(map[string]any)
	if !ok {
		return "", false, ErrPersistenceUnavailable
	}
	dirRaw, exists := pluginsMap["dir"]
	if !exists || dirRaw == nil {
		return "", false, nil
	}
	dirStr, ok := dirRaw.(string)
	if !ok {
		return "", false, ErrPersistenceUnavailable
	}
	return dirStr, true, nil
}

// rewriteLegacyPluginDirConfig checks whether raw YAML/JSON CPA config actually
// needs plugins.dir rewritten from fromDir to toDir. Already-canonical or
// unrelated configs return (nil, false, nil) immediately (even if they contain
// unrelated YAML anchors/aliases). When migration is needed, it strictly rejects
// ambiguous YAML constructs anywhere in the document (duplicate keys, anchors,
// aliases, merge keys, multi-document streams), updates ONLY plugins.dir from
// fromDir to toDir, and verifies that the effective decoded document differs
// solely at plugins.dir.
func rewriteLegacyPluginDirConfig(raw []byte, fromDir, toDir string) ([]byte, bool, error) {
	if fromDir == "" || toDir == "" || fromDir == toDir {
		return nil, false, nil
	}
	if len(raw) == 0 || len(raw) > maxDestinationConfigBytes {
		return nil, false, ErrPersistenceUnavailable
	}

	var doc yaml.Node
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	if err := dec.Decode(&doc); err != nil {
		return nil, false, ErrPersistenceUnavailable
	}
	var extra yaml.Node
	hasExtraDoc := !errors.Is(dec.Decode(&extra), io.EOF)
	if doc.Kind != yaml.DocumentNode || len(doc.Content) != 1 {
		return nil, false, ErrPersistenceUnavailable
	}
	root := doc.Content[0]
	if root.Kind != yaml.MappingNode {
		return nil, false, ErrPersistenceUnavailable
	}

	// Determine whether the effective config (resolving aliases/merges) or any
	// raw plugins.dir node targets fromDir before applying rewrite-only
	// YAML restrictions, so already-canonical configs with unrelated anchors or
	// aliases stay a fast no-op on every restart.
	var beforeMap map[string]any
	if err := yaml.Unmarshal(raw, &beforeMap); err != nil || beforeMap == nil {
		return nil, false, ErrPersistenceUnavailable
	}
	effectiveMatches := false
	if pluginsRaw, ok := beforeMap["plugins"]; ok && pluginsRaw != nil {
		if pluginsMap, ok := pluginsRaw.(map[string]any); ok {
			if dirVal, ok := pluginsMap["dir"].(string); ok && dirVal == fromDir {
				effectiveMatches = true
			}
		}
	}
	astMatches := astHasPluginDirValue(root, fromDir)
	if !effectiveMatches && !astMatches {
		return nil, false, nil
	}

	// Migration IS needed: now enforce strict single-document unambiguous YAML.
	if hasExtraDoc {
		return nil, false, ErrPersistenceUnavailable
	}
	if err := validateUnambiguousYAMLTree(root); err != nil {
		return nil, false, err
	}

	pluginsNode, found, err := uniqueMappingValue(root, "plugins")
	if err != nil {
		return nil, false, err
	}
	if !found || pluginsNode.Kind != yaml.MappingNode {
		return nil, false, ErrPersistenceUnavailable
	}

	dirNode, found, err := uniqueMappingValue(pluginsNode, "dir")
	if err != nil {
		return nil, false, err
	}
	if !found || dirNode.Kind != yaml.ScalarNode || dirNode.Tag != "!!str" {
		return nil, false, ErrPersistenceUnavailable
	}
	if dirNode.Value != fromDir {
		return nil, false, ErrPersistenceUnavailable
	}

	dirNode.Value = toDir
	if dirNode.Style == 0 {
		dirNode.Style = yaml.DoubleQuotedStyle
	}

	var buf bytes.Buffer
	enc := yaml.NewEncoder(&buf)
	enc.SetIndent(2)
	if err := enc.Encode(&doc); err != nil {
		_ = enc.Close()
		return nil, false, ErrPersistenceUnavailable
	}
	if err := enc.Close(); err != nil {
		return nil, false, ErrPersistenceUnavailable
	}
	out := buf.Bytes()

	// Re-parse and prove the emitted document is unambiguous and differs ONLY at
	// effective plugins.dir.
	if err := verifyRewrittenPluginDirDiff(beforeMap, out, toDir); err != nil {
		return nil, false, err
	}
	return out, true, nil
}

func astHasPluginDirValue(root *yaml.Node, target string) bool {
	if root == nil || root.Kind != yaml.MappingNode || len(root.Content)%2 != 0 {
		return false
	}
	for i := 0; i < len(root.Content); i += 2 {
		k := root.Content[i]
		v := root.Content[i+1]
		if k.Kind == yaml.ScalarNode && k.Value == "plugins" && v.Kind == yaml.MappingNode && len(v.Content)%2 == 0 {
			for j := 0; j < len(v.Content); j += 2 {
				pk := v.Content[j]
				pv := v.Content[j+1]
				if pk.Kind == yaml.ScalarNode && pk.Value == "dir" && pv.Kind == yaml.ScalarNode && pv.Value == target {
					return true
				}
			}
		}
	}
	return false
}

func validateUnambiguousYAMLTree(node *yaml.Node) error {
	if node == nil {
		return nil
	}
	if node.Kind == yaml.AliasNode || node.Anchor != "" {
		return ErrPersistenceUnavailable
	}
	switch node.Kind {
	case yaml.MappingNode:
		if len(node.Content)%2 != 0 {
			return ErrPersistenceUnavailable
		}
		seen := make(map[string]struct{}, len(node.Content)/2)
		for i := 0; i < len(node.Content); i += 2 {
			k := node.Content[i]
			v := node.Content[i+1]
			if k.Kind != yaml.ScalarNode || k.Anchor != "" || k.Tag == "!!merge" || k.Value == "<<" {
				return ErrPersistenceUnavailable
			}
			keyID := k.Tag + "\x00" + k.Value
			if _, dup := seen[keyID]; dup {
				return ErrPersistenceUnavailable
			}
			seen[keyID] = struct{}{}
			if err := validateUnambiguousYAMLTree(v); err != nil {
				return err
			}
		}
	case yaml.SequenceNode, yaml.DocumentNode:
		for _, child := range node.Content {
			if err := validateUnambiguousYAMLTree(child); err != nil {
				return err
			}
		}
	}
	return nil
}

func verifyRewrittenPluginDirDiff(beforeMap map[string]any, out []byte, wantDir string) error {
	var check yaml.Node
	dec := yaml.NewDecoder(bytes.NewReader(out))
	if err := dec.Decode(&check); err != nil {
		return ErrPersistenceUnavailable
	}
	var extra yaml.Node
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		return ErrPersistenceUnavailable
	}
	if check.Kind != yaml.DocumentNode || len(check.Content) != 1 || check.Content[0].Kind != yaml.MappingNode {
		return ErrPersistenceUnavailable
	}
	if err := validateUnambiguousYAMLTree(check.Content[0]); err != nil {
		return ErrPersistenceUnavailable
	}
	pluginsNode, found, err := uniqueMappingValue(check.Content[0], "plugins")
	if err != nil || !found || pluginsNode.Kind != yaml.MappingNode {
		return ErrPersistenceUnavailable
	}
	dirNode, found, err := uniqueMappingValue(pluginsNode, "dir")
	if err != nil || !found || dirNode.Kind != yaml.ScalarNode || dirNode.Tag != "!!str" || dirNode.Value != wantDir {
		return ErrPersistenceUnavailable
	}

	var afterMap map[string]any
	if err := yaml.Unmarshal(out, &afterMap); err != nil || afterMap == nil {
		return ErrPersistenceUnavailable
	}
	beforePlugins, ok := beforeMap["plugins"].(map[string]any)
	if !ok {
		return ErrPersistenceUnavailable
	}
	beforePlugins["dir"] = wantDir
	if !reflect.DeepEqual(beforeMap, afterMap) {
		return ErrPersistenceUnavailable
	}
	return nil
}

func uniqueMappingValue(mapping *yaml.Node, key string) (*yaml.Node, bool, error) {
	if mapping == nil || mapping.Kind != yaml.MappingNode || len(mapping.Content)%2 != 0 {
		return nil, false, ErrPersistenceUnavailable
	}
	var match *yaml.Node
	for i := 0; i < len(mapping.Content); i += 2 {
		k := mapping.Content[i]
		v := mapping.Content[i+1]
		if k.Kind == yaml.ScalarNode && k.Value == key {
			if match != nil {
				return nil, false, ErrPersistenceUnavailable
			}
			match = v
		}
	}
	if match == nil {
		return nil, false, nil
	}
	return match, true, nil
}

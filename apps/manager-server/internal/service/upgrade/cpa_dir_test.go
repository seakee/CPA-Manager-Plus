package upgrade

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func resolvedTempDir(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatalf("resolve temp dir: %v", err)
	}
	return dir
}

func TestPreflightExplicitCPADirRegularConfigClassifiesManagedStack(t *testing.T) {
	fixture := newSourceFixture(t, nil)

	cpaDir := filepath.Join(resolvedTempDir(t), "managed-cpa")
	if err := os.MkdirAll(cpaDir, 0o755); err != nil {
		t.Fatalf("mkdir cpaDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(cpaDir, "config.yaml"), []byte("version: \"8.0.55\"\nport: 8317\n"), 0o600); err != nil {
		t.Fatalf("write config.yaml: %v", err)
	}

	opts := declared()
	opts.CPADir = cpaDir
	report := preflight(t, fixture.root, opts)
	if !report.Ready {
		t.Fatalf("ready = false, blocked = %v, checks = %+v", report.Blocked, report.Checks)
	}
	check, found := checkByName(report, CheckCPAClassification)
	if !found || check.Status != StatusPass || check.Detail != "kind=managed_stack cpaVersion=8.0.55" {
		t.Fatalf("cpa_classification = %+v, want pass kind=managed_stack cpaVersion=8.0.55", check)
	}

	// Trailing separator on an explicit absolute directory stays valid.
	opts.CPADir = cpaDir + string(os.PathSeparator)
	trailingReport := preflight(t, fixture.root, opts)
	if !trailingReport.Ready {
		t.Fatalf("trailing separator ready = false, blocked = %v", trailingReport.Blocked)
	}
	trailingCheck, found := checkByName(trailingReport, CheckCPAClassification)
	if !found || trailingCheck.Detail != "kind=managed_stack cpaVersion=8.0.55" {
		t.Fatalf("trailing cpa_classification = %+v, want kind=managed_stack cpaVersion=8.0.55", trailingCheck)
	}

	// Regular config.yaml without top-level version reports unknown.
	if err := os.WriteFile(filepath.Join(cpaDir, "config.yaml"), []byte("port: 8317\n"), 0o600); err != nil {
		t.Fatalf("rewrite config.yaml: %v", err)
	}
	opts.CPADir = cpaDir
	unknownReport := preflight(t, fixture.root, opts)
	if !unknownReport.Ready {
		t.Fatalf("unknown version ready = false, blocked = %v", unknownReport.Blocked)
	}
	unknownCheck, found := checkByName(unknownReport, CheckCPAClassification)
	if !found || unknownCheck.Detail != "kind=managed_stack cpaVersion=unknown" {
		t.Fatalf("unknown cpa_classification = %+v, want kind=managed_stack cpaVersion=unknown", unknownCheck)
	}
}

func TestPreflightExplicitCPADirMissingDirectoryClassifiesExternal(t *testing.T) {
	fixture := newSourceFixture(t, nil)

	// Place a sibling ../legacy-cpa/config.yaml to verify explicit CPADir overrides the fallback.
	sibling := filepath.Join(filepath.Dir(fixture.root), "legacy-cpa")
	if err := os.MkdirAll(sibling, 0o755); err != nil {
		t.Fatalf("mkdir sibling legacy-cpa: %v", err)
	}
	if err := os.WriteFile(filepath.Join(sibling, "config.yaml"), []byte("version: 8.0.40\n"), 0o600); err != nil {
		t.Fatalf("write sibling config: %v", err)
	}

	opts := declared()
	opts.CPADir = filepath.Join(resolvedTempDir(t), "does-not-exist")
	report := preflight(t, fixture.root, opts)
	if !report.Ready {
		t.Fatalf("missing CPADir ready = false, blocked = %v", report.Blocked)
	}
	check, found := checkByName(report, CheckCPAClassification)
	if !found || check.Status != StatusPass || check.Detail != "kind=external" {
		t.Fatalf("missing CPADir check = %+v, want pass kind=external", check)
	}

	emptyDir := resolvedTempDir(t)
	opts.CPADir = emptyDir
	emptyReport := preflight(t, fixture.root, opts)
	if !emptyReport.Ready {
		t.Fatalf("empty CPADir ready = false, blocked = %v", emptyReport.Blocked)
	}
	emptyCheck, found := checkByName(emptyReport, CheckCPAClassification)
	if !found || emptyCheck.Status != StatusPass || emptyCheck.Detail != "kind=external" {
		t.Fatalf("empty CPADir check = %+v, want pass kind=external", emptyCheck)
	}
}

func TestPreflightExplicitCPADirSymlinksBlockWithCodeSourceSymlinked(t *testing.T) {
	fixture := newSourceFixture(t, nil)

	realDir := filepath.Join(resolvedTempDir(t), "real-cpa")
	if err := os.MkdirAll(realDir, 0o755); err != nil {
		t.Fatalf("mkdir realDir: %v", err)
	}
	realConfig := filepath.Join(realDir, "config.yaml")
	if err := os.WriteFile(realConfig, []byte("version: 8.0.55\n"), 0o600); err != nil {
		t.Fatalf("write realConfig: %v", err)
	}

	// 1. Symlinked CPA directory (both clean and with trailing slash).
	linkDir := filepath.Join(resolvedTempDir(t), "cpa-link")
	if err := os.Symlink(realDir, linkDir); err != nil {
		t.Fatalf("symlink cpa dir: %v", err)
	}
	for _, candidate := range []string{linkDir, linkDir + string(os.PathSeparator)} {
		opts := declared()
		opts.CPADir = candidate
		report := preflight(t, fixture.root, opts)
		requireBlocked(t, report, CodeSourceSymlinked)
		check, found := checkByName(report, CheckCPAClassification)
		if !found || check.Status != StatusBlocked || check.Code != CodeSourceSymlinked {
			t.Fatalf("symlink dir (%q) check = %+v, want blocked %s", candidate, check, CodeSourceSymlinked)
		}
		if strings.Contains(check.Detail, linkDir) || strings.Contains(check.Detail, realDir) {
			t.Fatalf("symlink dir detail leaked host path: %q", check.Detail)
		}
	}

	// 2. Regular CPA directory containing a symlinked config.yaml.
	regularDir := filepath.Join(resolvedTempDir(t), "regular-cpa")
	if err := os.MkdirAll(regularDir, 0o755); err != nil {
		t.Fatalf("mkdir regularDir: %v", err)
	}
	if err := os.Symlink(realConfig, filepath.Join(regularDir, "config.yaml")); err != nil {
		t.Fatalf("symlink config.yaml: %v", err)
	}
	opts := declared()
	opts.CPADir = regularDir
	fileReport := preflight(t, fixture.root, opts)
	requireBlocked(t, fileReport, CodeSourceSymlinked)
	fileCheck, found := checkByName(fileReport, CheckCPAClassification)
	if !found || fileCheck.Status != StatusBlocked || fileCheck.Code != CodeSourceSymlinked {
		t.Fatalf("symlink config check = %+v, want blocked %s", fileCheck, CodeSourceSymlinked)
	}
	if strings.Contains(fileCheck.Detail, regularDir) || strings.Contains(fileCheck.Detail, realConfig) {
		t.Fatalf("symlink config detail leaked host path: %q", fileCheck.Detail)
	}
}

func TestPreflightExplicitCPADirRejectsRelativeAndInvalidPaths(t *testing.T) {
	fixture := newSourceFixture(t, nil)

	notADir := filepath.Join(resolvedTempDir(t), "not-a-dir")
	if err := os.WriteFile(notADir, []byte("plain file\n"), 0o600); err != nil {
		t.Fatalf("write regular file: %v", err)
	}

	cases := []struct {
		name   string
		cpaDir string
	}{
		{name: "relative_name", cpaDir: "cpa"},
		{name: "relative_dot", cpaDir: "./cpa"},
		{name: "relative_parent", cpaDir: "../legacy-cpa"},
		{name: "traversal_segment", cpaDir: filepath.Join(resolvedTempDir(t), "a") + "/../b"},
		{name: "root_directory", cpaDir: string(os.PathSeparator)},
		{name: "nul_byte", cpaDir: filepath.Join(resolvedTempDir(t), "bad\x00cpa")},
		{name: "regular_file_target", cpaDir: notADir},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			opts := declared()
			opts.CPADir = tc.cpaDir
			report := preflight(t, fixture.root, opts)
			requireBlocked(t, report, CodeSourceUnreadable)
			check, found := checkByName(report, CheckCPAClassification)
			if !found || check.Status != StatusBlocked || check.Code != CodeSourceUnreadable {
				t.Fatalf("check = %+v, want blocked %s", check, CodeSourceUnreadable)
			}
			if strings.Contains(check.Detail, notADir) {
				t.Fatalf("detail leaked host path: %q", check.Detail)
			}
		})
	}
}

func TestPreflightEmptyCPADirPreservesLegacyCPASiblingFallback(t *testing.T) {
	fixture := newSourceFixture(t, nil)

	sibling := filepath.Join(filepath.Dir(fixture.root), "legacy-cpa")
	if err := os.MkdirAll(sibling, 0o755); err != nil {
		t.Fatalf("mkdir sibling legacy-cpa: %v", err)
	}
	if err := os.WriteFile(filepath.Join(sibling, "config.yaml"), []byte("version: 8.0.42\n"), 0o600); err != nil {
		t.Fatalf("write sibling config.yaml: %v", err)
	}

	report := preflight(t, fixture.root, declared())
	if !report.Ready {
		t.Fatalf("ready = false, blocked = %v", report.Blocked)
	}
	check, found := checkByName(report, CheckCPAClassification)
	if !found || check.Status != StatusPass || check.Detail != "kind=managed_stack cpaVersion=8.0.42" {
		t.Fatalf("fallback check = %+v, want pass kind=managed_stack cpaVersion=8.0.42", check)
	}
}

func TestPreflightExplicitCPADirAncestorSymlinksBlockWithCodeSourceSymlinked(t *testing.T) {
	fixture := newSourceFixture(t, nil)

	base := resolvedTempDir(t)
	realParent := filepath.Join(base, "real-parent")
	realNested := filepath.Join(realParent, "nested", "cpa")
	if err := os.MkdirAll(realNested, 0o755); err != nil {
		t.Fatalf("mkdir realNested: %v", err)
	}
	if err := os.WriteFile(filepath.Join(realNested, "config.yaml"), []byte("version: \"8.0.55\"\n"), 0o600); err != nil {
		t.Fatalf("write config.yaml: %v", err)
	}

	linkParent := filepath.Join(base, "link-parent")
	if err := os.Symlink(realParent, linkParent); err != nil {
		t.Fatalf("symlink parent: %v", err)
	}
	danglingParent := filepath.Join(base, "dangling-parent")
	if err := os.Symlink(filepath.Join(base, "missing-target"), danglingParent); err != nil {
		t.Fatalf("symlink dangling parent: %v", err)
	}

	for _, tc := range []struct {
		name   string
		cpaDir string
	}{
		{name: "symlinked_grandparent_existing_cpa", cpaDir: filepath.Join(linkParent, "nested", "cpa")},
		{name: "symlinked_parent_missing_cpa", cpaDir: filepath.Join(linkParent, "absent-cpa")},
		{name: "dangling_symlinked_parent", cpaDir: filepath.Join(danglingParent, "cpa")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			opts := declared()
			opts.CPADir = tc.cpaDir
			report := preflight(t, fixture.root, opts)
			requireBlocked(t, report, CodeSourceSymlinked)
			check, found := checkByName(report, CheckCPAClassification)
			if !found || check.Status != StatusBlocked || check.Code != CodeSourceSymlinked {
				t.Fatalf("check = %+v, want blocked %s", check, CodeSourceSymlinked)
			}
			if strings.Contains(check.Detail, base) || strings.Contains(check.Detail, tc.cpaDir) {
				t.Fatalf("detail leaked host path: %q", check.Detail)
			}
		})
	}

	// Missing nested directory under clean regular ancestors still classifies as external.
	t.Run("missing_nested_under_clean_ancestors_classifies_external", func(t *testing.T) {
		opts := declared()
		opts.CPADir = filepath.Join(base, "clean-missing-parent", "cpa")
		report := preflight(t, fixture.root, opts)
		if !report.Ready {
			t.Fatalf("ready = false, blocked = %v", report.Blocked)
		}
		check, found := checkByName(report, CheckCPAClassification)
		if !found || check.Status != StatusPass || check.Detail != "kind=external" {
			t.Fatalf("check = %+v, want pass kind=external", check)
		}
	})

	// Non-directory ancestor fails closed with CodeSourceUnreadable.
	t.Run("non_directory_ancestor_blocks_unreadable", func(t *testing.T) {
		fileAncestor := filepath.Join(base, "plain-file")
		if err := os.WriteFile(fileAncestor, []byte("x"), 0o600); err != nil {
			t.Fatalf("write fileAncestor: %v", err)
		}
		opts := declared()
		opts.CPADir = filepath.Join(fileAncestor, "cpa")
		report := preflight(t, fixture.root, opts)
		requireBlocked(t, report, CodeSourceUnreadable)
		check, found := checkByName(report, CheckCPAClassification)
		if !found || check.Status != StatusBlocked || check.Code != CodeSourceUnreadable {
			t.Fatalf("check = %+v, want blocked %s", check, CodeSourceUnreadable)
		}
	})
}

func TestPreflightExplicitCPADirNonRegularConfigBlocksWithCodeSourceUnreadable(t *testing.T) {
	fixture := newSourceFixture(t, nil)

	t.Run("config_yaml_is_directory", func(t *testing.T) {
		cpaDir := filepath.Join(resolvedTempDir(t), "cpa-dir-with-subdir-config")
		if err := os.MkdirAll(filepath.Join(cpaDir, "config.yaml"), 0o755); err != nil {
			t.Fatalf("mkdir config.yaml dir: %v", err)
		}
		opts := declared()
		opts.CPADir = cpaDir
		report := preflight(t, fixture.root, opts)
		requireBlocked(t, report, CodeSourceUnreadable)
		check, found := checkByName(report, CheckCPAClassification)
		if !found || check.Status != StatusBlocked || check.Code != CodeSourceUnreadable {
			t.Fatalf("directory config.yaml check = %+v, want blocked %s", check, CodeSourceUnreadable)
		}
		if strings.Contains(check.Detail, cpaDir) {
			t.Fatalf("directory config.yaml detail leaked host path: %q", check.Detail)
		}
	})

	t.Run("config_yaml_is_fifo", func(t *testing.T) {
		cpaDir := filepath.Join(resolvedTempDir(t), "cpa-dir-with-fifo-config")
		if err := os.MkdirAll(cpaDir, 0o755); err != nil {
			t.Fatalf("mkdir cpaDir: %v", err)
		}
		makeTestFIFO(t, filepath.Join(cpaDir, "config.yaml"))
		opts := declared()
		opts.CPADir = cpaDir
		report := preflight(t, fixture.root, opts)
		requireBlocked(t, report, CodeSourceUnreadable)
		check, found := checkByName(report, CheckCPAClassification)
		if !found || check.Status != StatusBlocked || check.Code != CodeSourceUnreadable {
			t.Fatalf("fifo config.yaml check = %+v, want blocked %s", check, CodeSourceUnreadable)
		}
		if strings.Contains(check.Detail, cpaDir) {
			t.Fatalf("fifo config.yaml detail leaked host path: %q", check.Detail)
		}
	})
}

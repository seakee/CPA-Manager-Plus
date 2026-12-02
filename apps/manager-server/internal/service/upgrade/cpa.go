package upgrade

import (
	"bufio"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// CPA classification vocabulary. It is an observation about which mount the
// source stack used; it deliberately says nothing about CPA version support.
const (
	CPAKindManagedStack = "managed_stack"
	CPAKindExternal     = "external"
	CPAVersionUnknown   = "unknown"
)

// classifyCPA reads only the presence of the managed CPA config and, when it is
// a regular file, its top-level version line. No CPA connection, credential
// read or import is attempted here.
func classifyCPA(legacyRoot, cpaDir string) Check {
	var (
		legacyCPADir string
		configPath   string
		label        = "legacy-cpa"
		explicit     bool
	)
	if trimmed := strings.TrimSpace(cpaDir); trimmed != "" {
		explicit = true
		label = "cpa-dir"
		cleaned, ok := cleanExplicitCPADir(trimmed)
		if !ok {
			return Check{
				Name:   CheckCPAClassification,
				Status: StatusBlocked,
				Code:   CodeSourceUnreadable,
				Detail: label + ": an absolute directory path is required",
			}
		}
		if missing, blocked := validateExplicitCPADirAncestors(cleaned, label); blocked != nil {
			return *blocked
		} else if missing {
			return Check{Name: CheckCPAClassification, Status: StatusPass, Detail: "kind=" + CPAKindExternal}
		}
		legacyCPADir = cleaned
		configPath = filepath.Join(legacyCPADir, "config.yaml")
	} else {
		configPath = filepath.Clean(filepath.Join(legacyRoot, managedCPAConfigRelativePath))
		legacyCPADir = filepath.Dir(configPath)
	}

	dirInfo, err := os.Lstat(legacyCPADir)
	if err != nil {
		if !explicit || errors.Is(err, os.ErrNotExist) {
			return Check{Name: CheckCPAClassification, Status: StatusPass, Detail: "kind=" + CPAKindExternal}
		}
		return Check{
			Name:   CheckCPAClassification,
			Status: StatusBlocked,
			Code:   CodeSourceUnreadable,
			Detail: label + ": directory could not be inspected",
		}
	}
	if dirInfo.Mode()&os.ModeSymlink != 0 {
		return Check{
			Name:   CheckCPAClassification,
			Status: StatusBlocked,
			Code:   CodeSourceSymlinked,
			Detail: label + ": a symbolic link is not accepted for this directory",
		}
	}
	if !dirInfo.IsDir() {
		if !explicit {
			return Check{Name: CheckCPAClassification, Status: StatusPass, Detail: "kind=" + CPAKindExternal}
		}
		return Check{
			Name:   CheckCPAClassification,
			Status: StatusBlocked,
			Code:   CodeSourceUnreadable,
			Detail: label + ": path is not a directory",
		}
	}
	cfgInfo, err := os.Lstat(configPath)
	if err != nil {
		if !explicit || errors.Is(err, os.ErrNotExist) {
			return Check{Name: CheckCPAClassification, Status: StatusPass, Detail: "kind=" + CPAKindExternal}
		}
		return Check{
			Name:   CheckCPAClassification,
			Status: StatusBlocked,
			Code:   CodeSourceUnreadable,
			Detail: label + "/config.yaml: file could not be inspected",
		}
	}
	if cfgInfo.Mode()&os.ModeSymlink != 0 {
		return Check{
			Name:   CheckCPAClassification,
			Status: StatusBlocked,
			Code:   CodeSourceSymlinked,
			Detail: label + "/config.yaml: a symbolic link is not accepted for this file",
		}
	}
	if !cfgInfo.Mode().IsRegular() {
		if explicit {
			return Check{
				Name:   CheckCPAClassification,
				Status: StatusBlocked,
				Code:   CodeSourceUnreadable,
				Detail: label + "/config.yaml: path is not a regular file",
			}
		}
		return Check{Name: CheckCPAClassification, Status: StatusPass, Detail: "kind=" + CPAKindExternal}
	}
	file, _, err := openRegularFileNoFollow(configPath)
	if err != nil {
		if errors.Is(err, ErrSourceSymlinked) {
			return Check{
				Name:   CheckCPAClassification,
				Status: StatusBlocked,
				Code:   CodeSourceSymlinked,
				Detail: label + "/config.yaml: a symbolic link is not accepted for this file",
			}
		}
		return Check{
			Name:   CheckCPAClassification,
			Status: StatusPass,
			Detail: "kind=" + CPAKindManagedStack + " cpaVersion=" + CPAVersionUnknown,
		}
	}
	defer func() { _ = file.Close() }()
	return Check{
		Name:   CheckCPAClassification,
		Status: StatusPass,
		Detail: "kind=" + CPAKindManagedStack + " cpaVersion=" + readCPAConfigVersionFrom(file),
	}
}

func cleanExplicitCPADir(raw string) (string, bool) {
	if strings.ContainsRune(raw, 0) || !filepath.IsAbs(raw) {
		return "", false
	}
	for _, part := range strings.Split(filepath.ToSlash(raw), "/") {
		if part == ".." {
			return "", false
		}
	}
	cleaned := filepath.Clean(raw)
	if cleaned == "." || cleaned == ".." || cleaned == string(filepath.Separator) {
		return "", false
	}
	if vol := filepath.VolumeName(cleaned); vol != "" && cleaned == vol+string(filepath.Separator) {
		return "", false
	}
	return cleaned, true
}

// validateExplicitCPADirAncestors inspects every strict ancestor directory
// component of an explicit --cpa-dir from the filesystem root downward with
// os.Lstat. Any symlinked ancestor blocks with CodeSourceSymlinked, any
// non-directory or unreadable ancestor blocks with CodeSourceUnreadable, and a
// missing ancestor under clean regular parents reports missing=true so the
// caller can still classify an absent explicit directory as external.
func validateExplicitCPADirAncestors(cleaned, label string) (missing bool, blocked *Check) {
	var ancestors []string
	for cur := filepath.Dir(cleaned); ; {
		parent := filepath.Dir(cur)
		if parent == cur {
			break
		}
		ancestors = append(ancestors, cur)
		cur = parent
	}
	for i := len(ancestors) - 1; i >= 0; i-- {
		info, err := os.Lstat(ancestors[i])
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return true, nil
			}
			return false, &Check{
				Name:   CheckCPAClassification,
				Status: StatusBlocked,
				Code:   CodeSourceUnreadable,
				Detail: label + ": directory could not be inspected",
			}
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return false, &Check{
				Name:   CheckCPAClassification,
				Status: StatusBlocked,
				Code:   CodeSourceSymlinked,
				Detail: label + ": a symbolic link is not accepted for this directory",
			}
		}
		if !info.IsDir() {
			return false, &Check{
				Name:   CheckCPAClassification,
				Status: StatusBlocked,
				Code:   CodeSourceUnreadable,
				Detail: label + ": path is not a directory",
			}
		}
	}
	return false, nil
}

// readCPAConfigVersionFrom returns the first top-level "version:" scalar from an
// already verified regular file, or unknown. Anything less trivial than that is
// left for the import step.
func readCPAConfigVersionFrom(file io.Reader) string {
	scanner := bufio.NewScanner(io.LimitReader(file, 64<<10))
	scanner.Buffer(make([]byte, 0, 64<<10), 64<<10)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, " ") || strings.HasPrefix(line, "\t") || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, found := strings.Cut(line, ":")
		if !found || strings.TrimSpace(key) != "version" {
			continue
		}
		value = strings.TrimSpace(value)
		value = strings.Trim(value, `"'`)
		if value == "" {
			return CPAVersionUnknown
		}
		return value
	}
	return CPAVersionUnknown
}

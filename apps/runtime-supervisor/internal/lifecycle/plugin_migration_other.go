//go:build !unix

package lifecycle

import (
	"os"
	"path/filepath"

	"github.com/seakee/cpa-manager-plus/apps/runtime-supervisor/internal/cpaprocess"
)

func ensurePluginDir(name string, child *cpaprocess.ChildIdentity) error {
	clean := filepath.Clean(name)
	if err := os.MkdirAll(clean, 0o700); err != nil {
		return err
	}
	if child != nil {
		if err := os.Chown(clean, int(child.UID), int(child.GID)); err != nil {
			return err
		}
	}
	return os.Chmod(clean, 0o700)
}

func (d *destination) migrateLegacyPluginsIfNeeded() error {
	return nil
}

// DestinationUsesGatewayPluginDir reports whether destination/config.yaml sets
// plugins.dir to <gatewayDir>/plugins on non-unix targets.
func DestinationUsesGatewayPluginDir(destinationRoot, gatewayAuth string) (bool, error) {
	return false, nil
}

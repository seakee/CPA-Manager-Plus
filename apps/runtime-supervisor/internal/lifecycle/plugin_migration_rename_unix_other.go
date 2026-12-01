//go:build unix && !linux && !darwin

package lifecycle

import (
	"errors"

	"golang.org/x/sys/unix"
)

func renameNoReplaceAt(dirFD int, oldName, newName string) error {
	if err := unix.Linkat(dirFD, oldName, dirFD, newName, 0); err != nil {
		return err
	}
	if err := unix.Unlinkat(dirFD, oldName, 0); err != nil && !errors.Is(err, unix.ENOENT) {
		return err
	}
	return nil
}

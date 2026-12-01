//go:build linux

package lifecycle

import "golang.org/x/sys/unix"

// renameNoReplaceAt atomically publishes oldName as newName inside dirFD in a
// single kernel syscall without ever replacing an existing entry and without
// creating an intermediate multi-link (Nlink == 2) state.
func renameNoReplaceAt(dirFD int, oldName, newName string) error {
	return unix.Renameat2(dirFD, oldName, dirFD, newName, unix.RENAME_NOREPLACE)
}

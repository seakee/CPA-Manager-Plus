//go:build linux

package main

import (
	"errors"

	"golang.org/x/sys/unix"
)

func renameNoReplaceAt(srcDirFD int, srcName string, dstDirFD int, dstName string) error {
	err := unix.Renameat2(srcDirFD, srcName, dstDirFD, dstName, unix.RENAME_NOREPLACE)
	if errors.Is(err, unix.ENOSYS) || errors.Is(err, unix.EINVAL) || errors.Is(err, unix.ENOTSUP) || errors.Is(err, unix.EOPNOTSUPP) {
		return linkNoReplaceAt(srcDirFD, srcName, dstDirFD, dstName)
	}
	return err
}

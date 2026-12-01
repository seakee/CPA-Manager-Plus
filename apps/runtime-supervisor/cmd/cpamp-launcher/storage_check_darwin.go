//go:build darwin

package main

import (
	"errors"

	"golang.org/x/sys/unix"
)

func renameNoReplaceAt(srcDirFD int, srcName string, dstDirFD int, dstName string) error {
	err := unix.RenameatxNp(srcDirFD, srcName, dstDirFD, dstName, unix.RENAME_EXCL)
	if errors.Is(err, unix.ENOSYS) || errors.Is(err, unix.EINVAL) || errors.Is(err, unix.ENOTSUP) || errors.Is(err, unix.EOPNOTSUPP) {
		return linkNoReplaceAt(srcDirFD, srcName, dstDirFD, dstName)
	}
	return err
}

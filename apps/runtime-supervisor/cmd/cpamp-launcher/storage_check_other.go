//go:build unix && !linux && !darwin

package main


func renameNoReplaceAt(srcDirFD int, srcName string, dstDirFD int, dstName string) error {
	return linkNoReplaceAt(srcDirFD, srcName, dstDirFD, dstName)
}

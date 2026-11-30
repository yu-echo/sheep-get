//go:build windows

package main

import "syscall"

// 子进程不弹黑框
func hideWindow() *syscall.SysProcAttr {
	const CREATE_NO_WINDOW = 0x08000000
	return &syscall.SysProcAttr{HideWindow: true, CreationFlags: CREATE_NO_WINDOW}
}

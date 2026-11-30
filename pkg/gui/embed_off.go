//go:build !embed

package main

// 开发态：不内嵌，读 exe 同级的 payload 目录
var payloadZip []byte

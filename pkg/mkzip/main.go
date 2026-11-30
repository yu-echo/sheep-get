package main

import (
	"archive/zip"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// 把 payload 目录打成 payload.zip，供 go:embed 内嵌
func main() {
	src := "payload"
	out := filepath.Join("gui", "payload.zip")
	f, err := os.Create(out)
	if err != nil {
		panic(err)
	}
	defer f.Close()
	zw := zip.NewWriter(f)

	count := 0
	var total int64
	err = filepath.Walk(src, func(p string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if info.IsDir() {
			return nil
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		hdr, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		hdr.Name = rel
		hdr.Method = zip.Deflate
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		n, err := io.Copy(w, in)
		in.Close()
		if err != nil {
			return err
		}
		count++
		total += n
		if count%2000 == 0 {
			fmt.Printf("  %d 个文件 %.0f MB\r\n", count, float64(total)/1048576)
		}
		return nil
	})
	if err != nil {
		panic(err)
	}
	if err := zw.Close(); err != nil {
		panic(err)
	}
	st, _ := os.Stat(out)
	fmt.Printf("打包 %d 个文件，原始 %.1f MB -> zip %.1f MB\n", count,
		float64(total)/1048576, float64(st.Size())/1048576)
	_ = strings.TrimSpace("")
}

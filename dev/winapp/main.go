// 排查用的小开关：关掉 / 打开《羊了个羊》小程序。
//
// 为什么要单独做：WMPFDebugger 的钩子挂在 AppletIndexContainer::OnLoadStart 上，
// 只在小程序「加载那一刻」生效。已经在跑的小程序必须先真正关掉窗口（不是最小化、
// 也不是再点一次快捷方式把它拉到前台），再重新打开，注入才会进去。
//
//	go run ./dev/winapp -close
//	go run ./dev/winapp -open
//	go run ./dev/winapp -list
package main

import (
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	user32               = syscall.NewLazyDLL("user32.dll")
	pEnumWindows         = user32.NewProc("EnumWindows")
	pGetWindowTextW      = user32.NewProc("GetWindowTextW")
	pGetWindowRect       = user32.NewProc("GetWindowRect")
	pGetWindowThreadProc = user32.NewProc("GetWindowThreadProcessId")
	pIsWindowVisible     = user32.NewProc("IsWindowVisible")
	pIsWindow            = user32.NewProc("IsWindow")
	pPostMessageW        = user32.NewProc("PostMessageW")

	kernel32                 = syscall.NewLazyDLL("kernel32.dll")
	pOpenProcess             = kernel32.NewProc("OpenProcess")
	pQueryFullProcessImageNm = kernel32.NewProc("QueryFullProcessImageNameW")
	pCloseHandle             = kernel32.NewProc("CloseHandle")
)

type rect struct{ Left, Top, Right, Bottom int32 }

const (
	processQueryLimitedInfo = 0x1000
	wmClose                 = 0x0010
)

func procName(pid uint32) string {
	h, _, _ := pOpenProcess.Call(processQueryLimitedInfo, 0, uintptr(pid))
	if h == 0 {
		return ""
	}
	defer pCloseHandle.Call(h)
	buf := make([]uint16, 1024)
	n := uint32(len(buf))
	ok, _, _ := pQueryFullProcessImageNm.Call(h, 0, uintptr(unsafe.Pointer(&buf[0])),
		uintptr(unsafe.Pointer(&n)))
	if ok == 0 {
		return ""
	}
	full := syscall.UTF16ToString(buf[:n])
	if i := strings.LastIndexAny(full, `\/`); i >= 0 {
		full = full[i+1:]
	}
	return strings.ToLower(full)
}

func winText(h uintptr) string {
	buf := make([]uint16, 512)
	n, _, _ := pGetWindowTextW.Call(h, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf[:n])
}

func miniappWindows() []uintptr {
	var out []uintptr
	cb := syscall.NewCallback(func(h uintptr, _ uintptr) uintptr {
		if vis, _, _ := pIsWindowVisible.Call(h); vis == 0 {
			return 1
		}
		var pid uint32
		pGetWindowThreadProc.Call(h, uintptr(unsafe.Pointer(&pid)))
		if procName(pid) != "wechatappex.exe" {
			return 1
		}
		var r rect
		pGetWindowRect.Call(h, uintptr(unsafe.Pointer(&r)))
		if r.Right-r.Left < 300 || r.Bottom-r.Top < 300 {
			return 1
		}
		t := winText(h)
		if strings.Contains(t, "羊") || t == "" {
			out = append(out, h)
		}
		return 1
	})
	pEnumWindows.Call(cb, 0)
	return out
}

func main() {
	doClose := flag.Bool("close", false, "关掉小程序窗口")
	doOpen := flag.Bool("open", false, "通过桌面快捷方式打开小程序")
	doList := flag.Bool("list", false, "列出小程序窗口")
	flag.Parse()

	wins := miniappWindows()
	fmt.Printf("找到 %d 个小程序窗口\n", len(wins))
	for _, h := range wins {
		var pid uint32
		pGetWindowThreadProc.Call(h, uintptr(unsafe.Pointer(&pid)))
		fmt.Printf("  句柄=%d pid=%d 标题=%q\n", h, pid, winText(h))
	}

	if *doClose {
		if len(wins) == 0 {
			fmt.Println("本来就没开，不用关")
			return
		}
		for _, h := range wins {
			pPostMessageW.Call(h, wmClose, 0, 0)
		}
		for i := 0; i < 25; i++ {
			time.Sleep(200 * time.Millisecond)
			alive := 0
			for _, h := range wins {
				if ok, _, _ := pIsWindow.Call(h); ok != 0 {
					alive++
				}
			}
			if alive == 0 {
				fmt.Println("已关闭")
				return
			}
		}
		left := 0
		for _, h := range wins {
			if ok, _, _ := pIsWindow.Call(h); ok != 0 {
				left++
			}
		}
		fmt.Printf("5 秒后还剩 %d 个窗口没关掉\n", left)
	}

	if *doOpen {
		lnk := filepath.Join(os.Getenv("USERPROFILE"), "Desktop", "羊了个羊：星球.lnk")
		c := exec.Command("cmd", "/c", "start", "", lnk)
		if err := c.Start(); err != nil {
			fmt.Println("打开失败:", err)
			return
		}
		fmt.Println("已通过快捷方式打开:", filepath.Base(lnk))
	}

	_ = doList
}

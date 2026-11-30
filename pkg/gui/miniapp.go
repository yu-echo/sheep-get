//go:build windows

package main

// 小程序重启：微信没给外部开放「打开某个小程序」的干净接口，
// 注入钩子（WMPFDebugger 挂的是 AppletIndexContainer::OnLoadStart）
// 也只在小程序「加载那一刻」生效 —— 所以「已经在跑的小程序」必须关掉重开。
//
// 重开按三级兜底：
//   1. 桌面/开始菜单里那个小程序快捷方式（微信里「添加到桌面」生成，带全部启动参数，
//      是最稳的一条路）
//   2. weixin://launchapplet/?app_id=<appid>（新版微信的协议，不一定放行）
//   3. 都没成 → 日志里说清楚，让用户点一下

import (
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
	pEnumWindows             = user32.NewProc("EnumWindows")
	pGetWindowThreadProcess  = user32.NewProc("GetWindowThreadProcessId")
	pPostMessageW            = user32.NewProc("PostMessageW")
	pIsWindow                = user32.NewProc("IsWindow")
	pIsWindowVisible         = user32.NewProc("IsWindowVisible")
	pOpenProcess             = kernel32.NewProc("OpenProcess")
	pQueryFullProcessImageNm = kernel32.NewProc("QueryFullProcessImageNameW")
	pCloseHandle             = kernel32.NewProc("CloseHandle")
	pShellExecuteW           = shell32.NewProc("ShellExecuteW")
)

const (
	PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
	WM_CLOSE_MSG                      = 0x0010
)

func procImageName(pid uint32) string {
	h, _, _ := pOpenProcess.Call(PROCESS_QUERY_LIMITED_INFORMATION, 0, uintptr(pid))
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

func winText(hw uintptr) string {
	buf := make([]uint16, 512)
	n, _, _ := pGetWindowTextW.Call(hw, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf[:n])
}

// findMiniappWindows 列出属于微信小程序宿主（WeChatAppEx.exe）的顶层窗口
func findMiniappWindows() []uintptr {
	var out []uintptr
	cb := syscall.NewCallback(func(hw uintptr, _ uintptr) uintptr {
		if vis, _, _ := pIsWindowVisible.Call(hw); vis == 0 {
			return 1
		}
		var pid uint32
		pGetWindowThreadProcess.Call(hw, uintptr(unsafe.Pointer(&pid)))
		if procImageName(pid) != "wechatappex.exe" {
			return 1
		}
		var r rect
		pGetWindowRect.Call(hw, uintptr(unsafe.Pointer(&r)))
		if r.Right-r.Left < 300 || r.Bottom-r.Top < 300 {
			return 1 // 小提示框之类，不是小程序主窗口
		}
		title := winText(hw)
		if strings.Contains(title, "羊") || title == "" {
			out = append(out, hw)
		}
		return 1
	})
	pEnumWindows.Call(cb, 0)
	return out
}

// closeMiniapp 关掉正在跑的《羊了个羊》
func closeMiniapp() bool {
	wins := findMiniappWindows()
	if len(wins) == 0 {
		return false
	}
	for _, hw := range wins {
		pPostMessageW.Call(hw, WM_CLOSE_MSG, 0, 0)
	}
	for i := 0; i < 20; i++ { // 最多等 4 秒
		time.Sleep(200 * time.Millisecond)
		alive := false
		for _, hw := range wins {
			if ok, _, _ := pIsWindow.Call(hw); ok != 0 {
				alive = true
				break
			}
		}
		if !alive {
			return true
		}
	}
	return true
}

/* ---------------- 版本 ---------------- */

// wmpfVersion 读出微信当前装的小程序运行时版本（RadiumWMPF 插件目录名）。
//
// 这个值很关键：注入靠的是 WMPFDebugger 里按版本存的符号地址表
// （frida/config/win32/addresses.<版本>.json）。微信自动更新会把运行时版本顶上去，
// 一旦顶到调试器还不认识的那一版，注入就会静默失效 —— 表面看是小程序连不上，
// 实际是版本对不上。把版本打进日志，出问题时一眼就能看出来。
func wmpfVersion() string {
	base := filepath.Join(os.Getenv("APPDATA"), "Tencent", "xwechat", "xplugin", "plugins", "RadiumWMPF")
	ents, err := os.ReadDir(base)
	if err != nil || len(ents) == 0 {
		return ""
	}
	best := ""
	for _, e := range ents {
		if !e.IsDir() || !strings.HasPrefix(e.Name(), "2") {
			continue
		}
		if e.Name() > best {
			best = e.Name()
		}
	}
	return best
}

// debuggerKnowsVersion 看调试器有没有这个版本的地址表。
func debuggerKnowsVersion(v string) bool {
	if v == "" {
		return false
	}
	p := filepath.Join(appDir, "WMPFDebugger", "frida", "config", "win32", "addresses."+v+".json")
	_, err := os.Stat(p)
	return err == nil
}

/* ---------------- appid ---------------- */

func appidFile() string {
	return filepath.Join(filepath.Dir(localAppDir()), "appid.txt")
}

func readAppid() string {
	b, err := os.ReadFile(appidFile())
	if err != nil {
		return ""
	}
	s := strings.TrimSpace(string(b))
	if strings.HasPrefix(s, "wx") && len(s) >= 18 {
		return s
	}
	return ""
}

func saveAppid(id string) {
	if !strings.HasPrefix(id, "wx") || len(id) < 18 {
		return
	}
	if readAppid() == id {
		return
	}
	_ = os.WriteFile(appidFile(), []byte(id), 0644)
}

// scanAppid 从微信的小程序本地存储里认出《羊了个羊》的 appid。
// 目录名就是 appid，认的办法是找里面写着游戏名的缓存文件（游戏自己的语言表）。
func scanAppid() string {
	base := filepath.Join(os.Getenv("APPDATA"), "Tencent", "xwechat", "radium", "users")
	users, err := os.ReadDir(base)
	if err != nil {
		return ""
	}
	needle := []byte("羊了个羊")
	deadline := time.Now().Add(8 * time.Second)
	for _, u := range users {
		local := filepath.Join(base, u.Name(), "applet", "local")
		ents, err := os.ReadDir(local)
		if err != nil {
			continue
		}
		for _, e := range ents {
			if !strings.HasPrefix(e.Name(), "wx") || !e.IsDir() {
				continue
			}
			if time.Now().After(deadline) {
				return ""
			}
			if dirHasBytes(filepath.Join(local, e.Name()), needle, 40) {
				return e.Name()
			}
		}
	}
	return ""
}

// dirHasBytes 在目录里找含有 needle 的文件；strides 控制最多读几个文件，别扫太久
func dirHasBytes(dir string, needle []byte, maxFiles int) bool {
	n := 0
	found := false
	filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err != nil || found || info.IsDir() {
			return nil
		}
		if n++; n > maxFiles {
			return fmt.Errorf("stop")
		}
		if info.Size() > 8<<20 {
			return nil
		}
		b, err := os.ReadFile(p)
		if err == nil && strings.Contains(string(b), string(needle)) {
			found = true
			return fmt.Errorf("stop")
		}
		return nil
	})
	return found
}

/* ---------------- 打开小程序 ---------------- */

// findShortcut 找带这个 appid 的快捷方式（微信「添加到桌面」生成的）
func findShortcut(appid string) string {
	if appid == "" {
		return ""
	}
	roots := []string{
		filepath.Join(os.Getenv("USERPROFILE"), "Desktop"),
		filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu"),
		`C:\Users\Public\Desktop`,
	}
	for _, root := range roots {
		var hit string
		filepath.Walk(root, func(p string, info os.FileInfo, err error) error {
			if err != nil || hit != "" || info.IsDir() {
				return nil
			}
			if !strings.HasSuffix(strings.ToLower(p), ".lnk") || info.Size() > 200<<10 {
				return nil
			}
			if b, err := os.ReadFile(p); err == nil {
				// lnk 里参数可能是 ASCII 也可能是 UTF-16
				if strings.Contains(string(b), appid) ||
					strings.Contains(string(b), utf16le(appid)) {
					hit = p
					return fmt.Errorf("stop")
				}
			}
			return nil
		})
		if hit != "" {
			return hit
		}
	}
	return ""
}

func utf16le(s string) string {
	u := syscall.StringToUTF16(s)
	b := make([]byte, 0, len(u)*2)
	for _, c := range u[:len(u)-1] {
		b = append(b, byte(c), byte(c>>8))
	}
	return string(b)
}

// openMiniapp 打开小程序：快捷方式优先，其次 weixin:// 协议
func openMiniapp(appid string) (string, error) {
	if p := findShortcut(appid); p != "" {
		c := exec.Command("cmd", "/c", "start", "", p)
		c.SysProcAttr = hideWindow()
		if err := c.Start(); err == nil {
			return "shortcut:" + filepath.Base(p), nil
		}
	}
	if appid == "" {
		return "", fmt.Errorf("还不知道这个小程序的 appid")
	}
	url := "weixin://launchapplet/?app_id=" + appid
	op, _ := syscall.UTF16PtrFromString("open")
	file, _ := syscall.UTF16PtrFromString(url)
	r, _, err := pShellExecuteW.Call(0, uintptr(unsafe.Pointer(op)),
		uintptr(unsafe.Pointer(file)), 0, 0, 1 /*SW_SHOWNORMAL*/)
	if r <= 32 {
		return "", fmt.Errorf("ShellExecute 失败(%d): %v", r, err)
	}
	return "weixin://launchapplet", nil
}

// waitMiniappWindow 等小程序窗口出现，用来确认「重开」是真的生效了
func waitMiniappWindow(d time.Duration) bool {
	deadline := time.Now().Add(d)
	for {
		if len(findMiniappWindows()) > 0 {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(500 * time.Millisecond)
	}
}

// gameReady 问一下现在能不能直接读到牌局（复用 autoflow 的 --probe 模式）
func gameReady() bool {
	if appDir == "" || nodeExe == "" {
		return false
	}
	cmd := exec.Command(nodeExe,
		filepath.Join(appDir, "app", "autoflow.mjs"), "--json", "--probe")
	cmd.Dir = filepath.Join(appDir, "app")
	cmd.SysProcAttr = hideWindow()
	cmd.Env = append(os.Environ(), "NODE_NO_WARNINGS=1")
	out, err := cmd.Output()
	if err != nil && len(out) == 0 {
		return false
	}
	return strings.Contains(string(out), `"t":"probe"`) && strings.Contains(string(out), `"ok":true`)
}

//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

/* ---------------- Win32 ---------------- */

var (
	user32   = syscall.NewLazyDLL("user32.dll")
	kernel32 = syscall.NewLazyDLL("kernel32.dll")
	gdi32    = syscall.NewLazyDLL("gdi32.dll")
	comctl32 = syscall.NewLazyDLL("comctl32.dll")
	shell32  = syscall.NewLazyDLL("shell32.dll")

	pRegisterClassExW = user32.NewProc("RegisterClassExW")
	pCreateWindowExW  = user32.NewProc("CreateWindowExW")
	pDefWindowProcW   = user32.NewProc("DefWindowProcW")
	pShowWindow       = user32.NewProc("ShowWindow")
	pUpdateWindow     = user32.NewProc("UpdateWindow")
	pGetMessageW      = user32.NewProc("GetMessageW")
	pTranslateMessage = user32.NewProc("TranslateMessage")
	pDispatchMessageW = user32.NewProc("DispatchMessageW")
	pPostQuitMessage  = user32.NewProc("PostQuitMessage")
	pSendMessageW     = user32.NewProc("SendMessageW")
	pSetTimer         = user32.NewProc("SetTimer")
	pKillTimer        = user32.NewProc("KillTimer")
	pMessageBoxW      = user32.NewProc("MessageBoxW")
	pLoadCursorW      = user32.NewProc("LoadCursorW")
	pEnableWindow     = user32.NewProc("EnableWindow")
	pIsWindowEnabled  = user32.NewProc("IsWindowEnabled")
	pGetClientRect    = user32.NewProc("GetClientRect")
	pSetWindowTextW   = user32.NewProc("SetWindowTextW")
	pGetWindowTextW   = user32.NewProc("GetWindowTextW")
	pDestroyWindow    = user32.NewProc("DestroyWindow")
	pDrawTextW        = user32.NewProc("DrawTextW")
	pInvalidateRect   = user32.NewProc("InvalidateRect")
	pBeginPaint       = user32.NewProc("BeginPaint")
	pEndPaint         = user32.NewProc("EndPaint")
	pGetDpiForSystem  = user32.NewProc("GetDpiForSystem")
	pSetDpiAwareness  = user32.NewProc("SetProcessDpiAwarenessContext")
	pAdjustWindowRect = user32.NewProc("AdjustWindowRectEx")
	pGetDC            = user32.NewProc("GetDC")
	pReleaseDC        = user32.NewProc("ReleaseDC")
	pEnumChildWindows = user32.NewProc("EnumChildWindows")
	pMapWindowPoints  = user32.NewProc("MapWindowPoints")
	pGetClassNameW    = user32.NewProc("GetClassNameW")
	pGetWindowRect    = user32.NewProc("GetWindowRect")
	pGetScrollInfo    = user32.NewProc("GetScrollInfo")
	pRedrawWindow     = user32.NewProc("RedrawWindow")
	pSetWindowLongPtr = user32.NewProc("SetWindowLongPtrW")
	pCallWindowProc   = user32.NewProc("CallWindowProcW")
	pSaveDC           = gdi32.NewProc("SaveDC")
	pBitBlt           = gdi32.NewProc("BitBlt")
	pRestoreDC        = gdi32.NewProc("RestoreDC")
	pSetViewportOrgEx = gdi32.NewProc("SetViewportOrgEx")

	pCreateFontW      = gdi32.NewProc("CreateFontW")
	pCreateSolidBrush = gdi32.NewProc("CreateSolidBrush")
	pCreatePen        = gdi32.NewProc("CreatePen")
	pSelectObject     = gdi32.NewProc("SelectObject")
	pRoundRect        = gdi32.NewProc("RoundRect")
	pSetTextColor     = gdi32.NewProc("SetTextColor")
	pSetBkColor       = gdi32.NewProc("SetBkColor")
	pSetBkMode        = gdi32.NewProc("SetBkMode")
	pGetStockObject   = gdi32.NewProc("GetStockObject")
	pMoveToEx         = gdi32.NewProc("MoveToEx")
	pLineTo           = gdi32.NewProc("LineTo")
	pCreateCompatDC   = gdi32.NewProc("CreateCompatibleDC")
	pCreateCompatBmp  = gdi32.NewProc("CreateCompatibleBitmap")
	pCreateDIBSection = gdi32.NewProc("CreateDIBSection")
	pGdiFlush         = gdi32.NewProc("GdiFlush")
	pGetDIBits        = gdi32.NewProc("GetDIBits")
	pDeleteObject     = gdi32.NewProc("DeleteObject")
	pDeleteDC         = gdi32.NewProc("DeleteDC")

	pInitCommonControlsEx = comctl32.NewProc("InitCommonControlsEx")
	pGetModuleHandleW     = kernel32.NewProc("GetModuleHandleW")
	pGetSystemMetrics     = user32.NewProc("GetSystemMetrics")
)

const (
	WS_OVERLAPPED   = 0x00000000
	WS_CAPTION      = 0x00C00000
	WS_SYSMENU      = 0x00080000
	WS_MINIMIZEBOX  = 0x00020000
	WS_CHILD        = 0x40000000
	WS_VISIBLE      = 0x10000000
	WS_TABSTOP      = 0x00010000
	WS_VSCROLL      = 0x00200000
	ES_MULTILINE    = 0x0004
	ES_AUTOVSCROLL  = 0x0040
	ES_READONLY     = 0x0800
	ES_NUMBER       = 0x2000
	ES_CENTER       = 0x0001
	BS_PUSHBUTTON   = 0x00000000
	BS_OWNERDRAW    = 0x0000000B
	SS_LEFT         = 0x00000000
	SS_RIGHT        = 0x00000002

	SW_SHOW = 5

	WM_CREATE         = 0x0001
	WM_DESTROY        = 0x0002
	WM_CLOSE          = 0x0010
	WM_PAINT          = 0x000F
	WM_ERASEBKGND     = 0x0014
	WM_DRAWITEM       = 0x002B
	WM_COMMAND        = 0x0111
	WM_TIMER          = 0x0113
	WM_SETFONT        = 0x0030
	WM_SETTEXT        = 0x000C
	WM_SETREDRAW      = 0x000B
	WM_CTLCOLORSTATIC = 0x0138
	WM_CTLCOLOREDIT   = 0x0133
	WM_CTLCOLORBTN    = 0x0135
	WM_VSCROLL        = 0x0115
	WM_MOUSEWHEEL     = 0x020A
	WM_KEYDOWN        = 0x0100
	WM_LBUTTONDOWN    = 0x0201
	WM_LBUTTONUP      = 0x0202
	WM_PRINT          = 0x0317
	WM_PRINTCLIENT    = 0x0318
	EM_SETSEL         = 0x00B1
	EM_REPLACESEL     = 0x00C2
	EM_LINESCROLL     = 0x00B6
	EM_SCROLLCARET    = 0x00B7
	EM_SETLIMITTEXT   = 0x00C5
	EM_LINEINDEX      = 0x00BB
	EM_GETLINECOUNT   = 0x00BA
	EM_GETFIRSTVISIBLELINE = 0x00CE
	WM_GETTEXTLENGTH  = 0x000E

	SB_VERT = 1

	// GetScrollInfo 的掩码 / RedrawWindow 的标志
	SIF_RANGE = 0x0001
	SIF_PAGE  = 0x0002
	SIF_POS   = 0x0004
	SIF_ALL   = 0x0017

	RDW_INVALIDATE = 0x0001
	RDW_ERASE      = 0x0004
	RDW_UPDATENOW  = 0x0100

	UDM_SETRANGE32 = 0x046F
	UDM_SETPOS32   = 0x0471

	UDS_SETBUDDYINT = 0x0002
	UDS_ALIGNRIGHT  = 0x0004
	UDS_AUTOBUDDY   = 0x0010
	UDS_ARROWKEYS   = 0x0020
	UDS_NOTHOUSANDS = 0x0080

	ICC_UPDOWN_CLASS = 0x00000010

	DS_SELECTED = 0x0001
	DS_DISABLED = 0x0004

	DT_LEFT        = 0x00000000
	DT_RIGHT       = 0x00000002
	DT_CENTER      = 0x00000001
	DT_VCENTER     = 0x00000004
	DT_SINGLELINE  = 0x00000020
	DT_END_ELLIPSIS = 0x00008000

	TRANSPARENT = 1
	PS_SOLID    = 0

	GWLP_USERDATA       = -21
	IDC_ARROW           = 32512
	MB_ICONERROR        = 0x10
	MB_ICONINFORMATION = 0x40
	MB_OK               = 0

	ID_START = 1001
	ID_STOP  = 1003

	TIMER_PUMP = 1
	TIMER_SHOT = 2
	TIMER_SCROLL = 3

	SB_LINEUP   = 0
	SB_LINEDOWN = 1
	SRCCOPY     = 0x00CC0020

	// WM_PRINT 位
	PRF_NONCLIENT  = 0x00000002
	PRF_CLIENT     = 0x00000004
	PRF_CHILDREN   = 0x00000010
	PRF_ERASEBKGND = 0x00000008
)

type wndClassExW struct {
	cbSize        uint32
	style         uint32
	lpfnWndProc   uintptr
	cbClsExtra    int32
	cbWndExtra    int32
	hInstance     syscall.Handle
	hIcon         syscall.Handle
	hCursor       syscall.Handle
	hbrBackground syscall.Handle
	lpszMenuName  *uint16
	lpszClassName *uint16
	hIconSm       syscall.Handle
}

type rect struct{ Left, Top, Right, Bottom int32 }

type point struct{ X, Y int32 }

type msg struct {
	hwnd    syscall.Handle
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	pt      point
}

type paintStruct struct {
	hdc         syscall.Handle
	fErase      int32
	rcPaint     rect
	fRestore    int32
	fIncUpdate  int32
	rgbReserved [32]byte
}

type drawItemStruct struct {
	CtlType    uint32
	CtlID      uint32
	itemID     uint32
	itemAction uint32
	itemState  uint32
	_          uint32
	hwndItem   syscall.Handle
	hDC        syscall.Handle
	rcItem     rect
	itemData   uintptr
}

type initCommonControlsEx struct {
	dwSize uint32
	dwICC  uint32
}

func u16(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		p, _ = syscall.UTF16PtrFromString("")
	}
	return p
}

func send(hwnd syscall.Handle, m uint32, w, l uintptr) uintptr {
	r, _, _ := pSendMessageW.Call(uintptr(hwnd), uintptr(m), w, l)
	return r
}

func setText(hwnd syscall.Handle, s string) {
	send(hwnd, WM_SETTEXT, 0, uintptr(unsafe.Pointer(u16(s))))
}

// neg 把正数转成 CreateFontW 要的负高度（两补码）
func neg(n int32) uintptr { return ^uintptr(n) + 1 }

func rgb(r, g, b uint32) uintptr {
	return uintptr(r) | uintptr(g)<<8 | uintptr(b)<<16 // COLORREF 是 BGR
}

/* ---------------- 配色与尺寸 ---------------- */

var (
	colBg      = rgb(0xF4, 0xF5, 0xF7)
	colWhite   = rgb(0xFF, 0xFF, 0xFF)
	colLine    = rgb(0xE3, 0xE6, 0xEC)
	colText    = rgb(0x1A, 0x1D, 0x24)
	colText2   = rgb(0x4B, 0x52, 0x62)
	colMuted   = rgb(0x9B, 0xA2, 0xAE)
	colAccent  = rgb(0x2F, 0x6B, 0xF5)
	colAccentD = rgb(0x1F, 0x55, 0xD2)
	colDisable = rgb(0xC2, 0xCC, 0xDE)
	colTrack   = rgb(0xE7, 0xEA, 0xF1)
	colOk      = rgb(0x18, 0xA0, 0x5A)
)

// 逻辑坐标 -> 设备像素
var uiScale = 1.0

func S(v int32) int32 { return int32(float64(v)*uiScale + 0.5) }

const (
	CLIENT_W = 780
	CLIENT_H = 700
)

/* ---------------- 全局状态 ---------------- */

type ctlKind int

const (
	kPrimary ctlKind = iota
	kGhost
)

type ctlInfo struct {
	kind  ctlKind
	label string
}

var (
	hMain   syscall.Handle
	hStatus syscall.Handle
	hPct    syscall.Handle
	hLog    syscall.Handle

	hBtnGo   syscall.Handle
	hBtnStop syscall.Handle

	fontTitle syscall.Handle
	fontSub   syscall.Handle
	fontBase  syscall.Handle
	fontSmall syscall.Handle
	fontLabel syscall.Handle
	fontBig   syscall.Handle
	fontLog   syscall.Handle
	fontBtn   syscall.Handle

	brBg, brWhite, brAccent, brAccentD, brDisable, brTrack, brLine uintptr
	penLine, penWhite2, penNull                             uintptr

	ctl_ = map[syscall.Handle]ctlInfo{}

	appDir  string // payload 根目录
	nodeExe string // node 路径
	logCh   = make(chan logItem, 4096)
	busy    bool

	logBytes   int  // 已灌进 EDIT 的字符数，超了就清一次
	logTicking bool // 日志区最后一行是不是「还会被原地改写」的进度行
	tickStart  int  // 进度行在 EDIT 里的起始字符位置（改写就从这儿到结尾）

	progressPermille int32

	// 日志控件的原始窗口过程，子类化之后要靠它把消息传下去
	oldLogProc uintptr

	// --scrolltest 用：先灌一大段日志、模拟滚动，然后从屏幕 DC 抓真实像素
	scrollTest  bool
	scrollPath  string
	scrollStage int
)

// logItem 一条待写入日志区的内容。
// tick 行是原地刷新的进度（比如「方案计算中 23s」）：它永远占最后一行，
// 有新内容就改写它自己，而不是另起一行往下刷屏。
type logItem struct {
	text string
	tick bool
}

func stamp() string { return time.Now().Format("15:04:05") }

func logLine(s string) {
	line := stamp() + " " + s
	writeLogLine(line)
	select {
	case logCh <- logItem{text: line}:
	default:
	}
}

// logTick 提交一条「原地刷新」的进度，界面上只会占一行，数字变了就改写它
func logTick(s string) {
	// 无窗口模式没有日志区可以改写，写进文件又只会刷屏，直接丢掉
	if headless {
		return
	}
	line := stamp() + " " + s
	select {
	case logCh <- logItem{text: line, tick: true}:
	default:
	}
}

// Win32 的多行 EDIT 只把 \r\n 当换行，光有 \n 会被吞掉、
// 于是好几行挤在同一行上（看起来就是叠字）。子进程的日志多半是裸 \n，
// 所以入框之前统一成 \r\n。
func crlf(s string) string {
	if !strings.Contains(s, "\n") {
		return s
	}
	s = strings.ReplaceAll(s, "\r\n", "\n")
	return strings.ReplaceAll(s, "\n", "\r\n")
}

type scrollInfo struct {
	cbSize    uint32
	fMask     uint32
	nMin      int32
	nMax      int32
	nPage     uint32
	nPos      int32
	nTrackPos int32
}

// scrollState 看用户现在是不是停在日志最底部。停在底部才跟着滚，
// 往上翻着看历史的时候别把他拽回去。
func scrollState() (atBottom bool, firstLine int32) {
	si := scrollInfo{cbSize: uint32(unsafe.Sizeof(scrollInfo{})), fMask: SIF_RANGE | SIF_PAGE | SIF_POS}
	pGetScrollInfo.Call(uintptr(hLog), SB_VERT, uintptr(unsafe.Pointer(&si)))
	atBottom = int(si.nPos)+int(si.nPage) >= int(si.nMax)
	firstLine = int32(send(hLog, EM_GETFIRSTVISIBLELINE, 0, 0))
	return
}

// editLog 往日志区写内容。
//
// 早先直接 EM_SETSEL 到底 + EM_REPLACESEL + EM_SCROLLCARET，滚动时会叠字：
// EDIT 是增量重画的，内容一超出一屏，滚动后旧像素没被擦掉，就跟新行糊在一起。
// 所以这里改成：先关重画 → 改内容 → 需要时把滚动位置放回去 → 开重画 → 整块重绘。
func editLog(fn func()) {
	atBottom, first := scrollState()
	send(hLog, WM_SETREDRAW, 0, 0)
	fn()
	if atBottom {
		send(hLog, EM_SCROLLCARET, 0, 0)
	} else if cur := int32(send(hLog, EM_GETFIRSTVISIBLELINE, 0, 0)); cur != first {
		// EM_SETSEL 会把光标所在行滚进视野，用户往上翻的时候要还原回去
		send(hLog, EM_LINESCROLL, 0, uintptr(int64(first-cur)))
	}
	send(hLog, WM_SETREDRAW, 1, 0)
	pRedrawWindow.Call(uintptr(hLog), 0, 0, RDW_INVALIDATE|RDW_ERASE|RDW_UPDATENOW)
}

// logSubclass 给日志控件换个窗口过程，滚动之后强制整块重绘。
//
// 为什么：Win32 的多行 EDIT 在内容超过一屏以后，滚动是「搬像素 + 补画新露出来
// 的那一行」做的。只要有一次没搬干净，旧的字就留在原地跟新行糊在一起 ——
// 这就是「滚动会叠字」。改内容那边的 WM_SETREDRAW 挡不住用户自己拖滚动条，
// 所以在滚动类消息处理完之后直接让整个客户区失效重画，一次到位。
func logSubclass(hwnd syscall.Handle) {
	cb := syscall.NewCallback(func(h syscall.Handle, m uint32, w, l uintptr) uintptr {
		r, _, _ := pCallWindowProc.Call(oldLogProc, uintptr(h), uintptr(m), w, l)
		switch m {
		case WM_VSCROLL, WM_MOUSEWHEEL, WM_KEYDOWN, WM_LBUTTONDOWN, WM_LBUTTONUP:
			pInvalidateRect.Call(uintptr(h), 0, 1)
			pUpdateWindow.Call(uintptr(h))
		}
		return r
	})
	old, _, _ := pSetWindowLongPtr.Call(uintptr(hwnd), ^uintptr(3) /* GWLP_WNDPROC = -4 */, cb)
	if old == 0 {
		return
	}
	oldLogProc = old
}

/* applyLog 把一条日志落到 EDIT 里。
 *
 * 普通行：追加 + 换行。
 * tick 行：不加结尾换行，永远占最后一行；下一条 tick 来了就把这行整行换掉。
 *          下一条普通日志来了才把它「钉死」（补一个换行再接新行）。
 *
 * 改写起点必须自己记（tickStart = 当前字符数），**不能用 EM_LINEINDEX(EM_GETLINECOUNT-1)**：
 * EM_GETLINECOUNT / EM_LINEINDEX 数的是「显示行」，一行中文长日志会软换行成两三行，
 * 于是取到的起点落在上一行的中间 —— 从那儿替换到结尾，等于把上一行的尾巴切掉
 * 再糊上新进度行。日志区看起来就是「叠字」。
 */
func applyLog(it logItem) {
	text := crlf(it.text)
	if it.tick {
		if logTicking {
			editLog(func() {
				send(hLog, EM_SETSEL, uintptr(tickStart), ^uintptr(0))
				send(hLog, EM_REPLACESEL, 0, uintptr(unsafe.Pointer(u16(text))))
			})
			logBytes += len(text)
			return
		}
		tickStart = int(send(hLog, WM_GETTEXTLENGTH, 0, 0))
		editLog(func() {
			send(hLog, EM_SETSEL, ^uintptr(0), ^uintptr(0))
			send(hLog, EM_REPLACESEL, 0, uintptr(unsafe.Pointer(u16(text))))
		})
		logTicking = true
		logBytes += len(text)
		return
	}

	txt := text + "\r\n"
	if logTicking {
		// 上一行是还没收尾的进度行，先给它补上换行
		txt = "\r\n" + txt
		logTicking = false
	}
	editLog(func() {
		send(hLog, EM_SETSEL, ^uintptr(0), ^uintptr(0))
		send(hLog, EM_REPLACESEL, 0, uintptr(unsafe.Pointer(u16(txt))))
	})
	logBytes += len(txt)
}

func flushLog() {
	items := make([]logItem, 0, 16)
	for {
		select {
		case it := <-logCh:
			// 一次定时器里可能攒了好几条 tick，只留最后一条，
			// 中间那些没人看得见，还白白重画
			if it.tick && len(items) > 0 && items[len(items)-1].tick {
				items[len(items)-1] = it
				continue
			}
			items = append(items, it)
		default:
			if len(items) == 0 {
				return
			}
			for _, it := range items {
				applyLog(it)
			}
			if logBytes > 120_000 {
				setText(hLog, "（日志已清空）\r\n")
				logBytes = 0
				logTicking = false
				tickStart = 0
			}
			return
		}
	}
}

func setStatus(s string) { setText(hStatus, s) }

func setProgress(p int) {
	progressPermille = int32(p)
	r := &rect{S(28), S(214), S(752), S(226)}
	pInvalidateRect.Call(uintptr(hMain), uintptr(unsafe.Pointer(r)), 0)
}

func setBusy(b bool) {
	busy = b
	pEnableWindow.Call(uintptr(hBtnGo), boolPtr(!b))
	pEnableWindow.Call(uintptr(hBtnStop), boolPtr(b))
	invalidate(hBtnGo)
	invalidate(hBtnStop)
}

func invalidate(h syscall.Handle) {
	if h != 0 {
		pInvalidateRect.Call(uintptr(h), 0, 1)
	}
}

func boolPtr(b bool) uintptr {
	if b {
		return 1
	}
	return 0
}

func getText(h syscall.Handle) string {
	buf := make([]uint16, 128)
	n, _, _ := pGetWindowTextW.Call(uintptr(h), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return strings.TrimSpace(syscall.UTF16ToString(buf[:n]))
}

func getNum(h syscall.Handle, def, lo, hi int) int {
	t := getText(h)
	v, err := strconv.Atoi(t)
	if err != nil {
		return def
	}
	if v < lo {
		v = lo
	}
	if v > hi {
		v = hi
	}
	return v
}

/* ---------------- GDI 绘制 ---------------- */

func gdiFill(hdc syscall.Handle, r rect, br, pen uintptr, rad int32) {
	ob, _, _ := pSelectObject.Call(uintptr(hdc), br)
	op, _, _ := pSelectObject.Call(uintptr(hdc), pen)
	pRoundRect.Call(uintptr(hdc), uintptr(r.Left), uintptr(r.Top),
		uintptr(r.Right), uintptr(r.Bottom), uintptr(rad), uintptr(rad))
	pSelectObject.Call(uintptr(hdc), ob)
	pSelectObject.Call(uintptr(hdc), op)
}

func gdiHLine(hdc syscall.Handle, x1, x2, y int32, pen uintptr) {
	op, _, _ := pSelectObject.Call(uintptr(hdc), pen)
	pMoveToEx.Call(uintptr(hdc), uintptr(x1), uintptr(y), 0)
	pLineTo.Call(uintptr(hdc), uintptr(x2), uintptr(y))
	pSelectObject.Call(uintptr(hdc), op)
}

func gdiText(hdc syscall.Handle, s string, r rect, flags uintptr, col uintptr, f syscall.Handle) {
	if f != 0 {
		pSelectObject.Call(uintptr(hdc), uintptr(f))
	}
	pSetTextColor.Call(uintptr(hdc), col)
	pSetBkMode.Call(uintptr(hdc), TRANSPARENT)
	pDrawTextW.Call(uintptr(hdc), uintptr(unsafe.Pointer(u16(s))), ^uintptr(0),
		uintptr(unsafe.Pointer(&r)), flags)
}

func drawButton(hdc syscall.Handle, r rect, label string, primary, enabled, pressed bool) {
	rad := S(10)
	if primary {
		bg := brAccent
		if !enabled {
			bg = brDisable
		} else if pressed {
			bg = brAccentD
		}
		gdiFill(hdc, r, bg, penNull, rad)
		gdiText(hdc, label, r, DT_CENTER|DT_VCENTER|DT_SINGLELINE, colWhite, fontBtn)
		return
	}
	bg := brWhite
	if pressed && enabled {
		bg = brLine
	}
	gdiFill(hdc, r, bg, penLine, rad)
	fg := colText2
	if !enabled {
		fg = colMuted
	}
	gdiText(hdc, label, r, DT_CENTER|DT_VCENTER|DT_SINGLELINE, fg, fontBtn)
}

func drawProgressBar(hdc syscall.Handle) {
	tr := rect{S(28), S(214), S(752), S(224)}
	rad := (tr.Bottom - tr.Top)
	gdiFill(hdc, tr, brTrack, penNull, rad)
	w := tr.Right - tr.Left
	fw := int32(int(w) * int(progressPermille) / 1000)
	if fw > 0 {
		if fw < tr.Bottom-tr.Top {
			fw = tr.Bottom - tr.Top
		}
		gdiFill(hdc, rect{tr.Left, tr.Top, tr.Left + fw, tr.Bottom}, brAccent, penNull, rad)
	}
}

// paintAll 画整个客户区背景层（分隔线、日志白卡、进度条）。
// WM_PAINT 和 --shot 自渲染共用同一份，保证截出来的就是屏幕上看到的。
func paintAll(H syscall.Handle) {
	gdiHLine(H, S(28), S(752), S(94), penLine)
	gdiFill(H, rect{S(28), S(268), S(752), S(678)}, brWhite, penLine, S(12))
	drawProgressBar(H)
}

/* ---------------- 窗口过程 ---------------- */

func wndProc(hwnd syscall.Handle, m uint32, wParam, lParam uintptr) uintptr {
	switch m {
	case WM_CREATE:
		mk := func(cls, text string, style uintptr, x, y, w, h int32, id uintptr, f syscall.Handle) syscall.Handle {
			hs, _, _ := pCreateWindowExW.Call(0,
				uintptr(unsafe.Pointer(u16(cls))), uintptr(unsafe.Pointer(u16(text))),
				style|WS_CHILD|WS_VISIBLE, uintptr(S(x)), uintptr(S(y)), uintptr(S(w)), uintptr(S(h)),
				uintptr(hwnd), id, 0, 0)
			hh := syscall.Handle(hs)
			if f != 0 {
				send(hh, WM_SETFONT, uintptr(f), 1)
			}
			return hh
		}

		// 标题
		mk("STATIC", "羊羊一键过关", SS_LEFT, 28, 20, 500, 34, 0, fontTitle)
		mk("STATIC", "微信小游戏《羊了个羊》· 自动清盘 · 一路通关到没有关卡为止", SS_LEFT, 28, 58, 620, 20, 0, fontSub)

		// 主按钮。设置项全砍了：点「开始」就一直过下去，只有「停止」能叫停
		hBtnGo = mk("BUTTON", "", BS_OWNERDRAW|WS_TABSTOP, 28, 112, 176, 48, ID_START, 0)
		ctl_[hBtnGo] = ctlInfo{kind: kPrimary, label: "开始过关"}
		hBtnStop = mk("BUTTON", "", BS_OWNERDRAW|WS_TABSTOP, 216, 112, 110, 48, ID_STOP, 0)
		ctl_[hBtnStop] = ctlInfo{kind: kGhost, label: "停止"}
		pEnableWindow.Call(uintptr(hBtnStop), 0)

		// 状态 + 百分比
		hStatus = mk("STATIC", "正在初始化…", SS_LEFT, 28, 178, 540, 26, 0, fontBig)
		hPct = mk("STATIC", "", SS_RIGHT, 576, 180, 176, 24, 0, fontBase)

		// 日志
		mk("STATIC", "运行日志", SS_LEFT, 28, 240, 120, 20, 0, fontSmall)
		hLog = mk("EDIT", "", WS_VSCROLL|ES_MULTILINE|ES_AUTOVSCROLL|ES_READONLY, 42, 280, 696, 386, 0, fontLog)
		send(hLog, EM_SETLIMITTEXT, 120_000, 0)
		logSubclass(hLog)

		if shotPath != "" && !shotLive && !scrollTest {
			seedDemo()
			return 0
		}
		if scrollTest {
			return 0
		}
		go func() {
			if err := initEnv(); err != nil {
				setStatus("初始化失败")
				msgBox(err.Error(), MB_ICONERROR|MB_OK)
				return
			}
			setStatus("就绪 · 打开微信里的《羊了个羊》，再点「开始过关」")
			// 调试器先起好：注入只在小游戏启动那一刻生效，
			// 等用户点了按钮才起，游戏往往已经开着，就注不进去了
			if err := ensureDebugger(); err != nil {
				logLine("✗ 调试器没起来：" + err.Error())
				setStatus("调试器启动失败 · 看下面日志")
				return
			}
			logLine("调试器已就绪 · 现在打开小游戏")
			setStatus("调试器就绪 · 打开微信里的《羊了个羊》")
		}()
		return 0

	case WM_COMMAND:
		id := int(wParam & 0xffff)
		/* 注意别把「停止」一起拦掉。
		 * 原来这里是 `if busy { return 0 }` 挡在 switch 前面 —— 跑着的时候 busy 一定是 true，
		 * 于是点「停止」也直接 return，按钮形同虚设。只有「开始」需要防重复点。 */
		switch id {
		case ID_START:
			if busy {
				return 0
			}
			go runFlow()
		case ID_STOP:
			stopFlow()
		}
		return 0

	case WM_DRAWITEM:
		d := (*drawItemStruct)(unsafe.Pointer(lParam))
		info, ok := ctl_[d.hwndItem]
		if !ok {
			return 0
		}
		// 用 IsWindowEnabled 查真实状态：itemState 里的 DS_DISABLED 在
		// WM_PRINT 打印时并不可靠
		isOn, _, _ := pIsWindowEnabled.Call(uintptr(d.hwndItem))
		enabled := isOn != 0
		pressed := d.itemState&DS_SELECTED != 0
		switch info.kind {
		case kPrimary:
			drawButton(d.hDC, d.rcItem, info.label, true, enabled, pressed)
		case kGhost:
			drawButton(d.hDC, d.rcItem, info.label, false, enabled, pressed)
		}
		return 1

	case WM_ERASEBKGND:
		{
			hdc := syscall.Handle(wParam)
			gdiFill(hdc, rect{0, 0, S(CLIENT_W) + 1, S(CLIENT_H) + 1}, brBg, penNull, 0)
		}
		return 1

	case WM_PAINT:
		{
			var ps paintStruct
			hdc, _, _ := pBeginPaint.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&ps)))
			paintAll(syscall.Handle(hdc))
			pEndPaint.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&ps)))
		}
		return 0

	// --shot 自渲染时会走到这里：把客户区画到给定的 DC 上
	case WM_PRINTCLIENT:
		paintAll(syscall.Handle(wParam))
		return 0

	// --shot 自渲染的入口。不交给 DefWindowProc，因为它给子控件设的坐标原点
	// 跟客户区对不上（实测整体偏下 30 多个像素），截出来的图和屏幕上不一致。
	case WM_PRINT:
		{
			hdc := syscall.Handle(wParam)
			paintAll(hdc)
			if lParam&PRF_CHILDREN != 0 {
				cb := syscall.NewCallback(func(ch uintptr, _ uintptr) uintptr {
					var r rect
					pGetWindowRect.Call(ch, uintptr(unsafe.Pointer(&r)))
					pt := [2]point{{r.Left, r.Top}, {r.Right, r.Bottom}}
					pMapWindowPoints.Call(0, uintptr(hwnd), uintptr(unsafe.Pointer(&pt[0])), 2)
					pSaveDC.Call(uintptr(hdc))
					pSetViewportOrgEx.Call(uintptr(hdc), uintptr(pt[0].X), uintptr(pt[0].Y), 0)
					send(syscall.Handle(ch), WM_PRINT, uintptr(hdc), PRF_CLIENT|PRF_NONCLIENT)
					pRestoreDC.Call(uintptr(hdc), ^uintptr(0))
					return 1
				})
				pEnumChildWindows.Call(uintptr(hwnd), cb, 0)
			}
		}
		return 0

	case WM_CTLCOLORSTATIC:
		{
			hdc := syscall.Handle(wParam)
			target := syscall.Handle(lParam)
			// 只读 EDIT 走的是 STATIC 这一路，日志区要跟自己画的白卡同色，
			// 否则会透出页面底色，白卡就白做了
			if target == hLog {
				pSetBkMode.Call(uintptr(hdc), TRANSPARENT)
				pSetBkColor.Call(uintptr(hdc), colWhite)
				pSetTextColor.Call(uintptr(hdc), colText2)
				return brWhite
			}
			col := colText2
			if target == hStatus {
				col = colText
			} else if target == hPct {
				col = colMuted
			}
			pSetBkMode.Call(uintptr(hdc), TRANSPARENT)
			pSetTextColor.Call(uintptr(hdc), col)
		}
		return brBg

	// 自绘按钮的底色还是由系统按 WM_CTLCOLORBTN 填的，默认是按钮灰，
	// 在浅灰页面上会露出一块色差，这里统一成页面底色
	case WM_CTLCOLORBTN:
		pSetBkColor.Call(wParam, colBg)
		return brBg

	case WM_CTLCOLOREDIT:
		{
			hdc := syscall.Handle(wParam)
			pSetBkColor.Call(uintptr(hdc), colWhite)
			pSetTextColor.Call(uintptr(hdc), colText)
		}
		return brWhite

	case WM_TIMER:
		if wParam == TIMER_SHOT {
			pKillTimer.Call(uintptr(hwnd), TIMER_SHOT)
			dumpLayout(hwnd)
			if err := snapClient(hwnd, shotPath); err != nil {
				fileLog("SHOT FAIL: " + err.Error())
			} else {
				fileLog("SHOT OK -> " + shotPath)
			}
			pDestroyWindow.Call(uintptr(hwnd))
			return 0
		}
		if wParam == TIMER_SCROLL {
			pKillTimer.Call(uintptr(hwnd), TIMER_SCROLL)
			if scrollStage == 0 {
				// 灌一大段够滚的日志，再上下拖几十行，把「叠字」引出来
				scrollStage = 1
				fillLongLog()
				for i := 0; i < 40; i++ {
					send(hLog, WM_VSCROLL, SB_LINEUP, 0)
				}
				for i := 0; i < 5; i++ {
					send(hLog, WM_VSCROLL, SB_LINEDOWN, 0)
				}
				pUpdateWindow.Call(uintptr(hwnd))
				pSetTimer.Call(uintptr(hwnd), TIMER_SCROLL, 1000, 0)
				return 0
			}
			if err := snapScreen(hwnd, scrollPath); err != nil {
				fileLog("SCROLLSHOT FAIL: " + err.Error())
			} else {
				fileLog("SCROLLSHOT OK -> " + scrollPath)
			}
			pDestroyWindow.Call(uintptr(hwnd))
			return 0
		}
		flushLog()
		return 0

	case WM_CLOSE:
		shutdownAll()
		pDestroyWindow.Call(uintptr(hwnd))
		return 0

	case WM_DESTROY:
		pKillTimer.Call(uintptr(hwnd), TIMER_PUMP)
		pPostQuitMessage.Call(0)
		return 0
	}
	r, _, _ := pDefWindowProcW.Call(uintptr(hwnd), uintptr(m), wParam, lParam)
	return r
}

/* ---------------- 启动 ---------------- */

func main() {
	// Win32 的窗口消息是按线程投递的：窗口属于创建它的那个线程，消息也只进
	// 那个线程的队列。Go 的 goroutine 会在线程之间迁移，一旦主 goroutine 换了
	// 线程再调 GetMessageW，就再也收不到自己的消息 —— 表现就是窗口画出来以后
	// 一点反应都没有（未响应）。所以必须把消息循环钉死在这一个线程上。
	runtime.LockOSThread()

	// 按像素对齐：不声明 DPI 感知的话系统会整窗位图拉伸，字会糊
	pSetDpiAwareness.Call(uintptr(^uintptr(3))) // PER_MONITOR_AWARE_V2 = -4

	if len(os.Args) > 1 && os.Args[1] == "--extract" {
		headless = true
		openLogFile()
		d, err := resolveAppDir()
		if err != nil {
			fileLog("EXTRACT FAIL: " + err.Error())
			os.Exit(2)
		}
		fileLog("EXTRACT OK -> " + d)
		os.Exit(0)
	}

	// 环境自检：只看运行目录和 node（内置那份能不能找到），不起调试器、不打牌
	if len(os.Args) > 1 && os.Args[1] == "--envtest" {
		headless = true
		openLogFile()
		if err := initEnv(); err != nil {
			fileLog("ENVTEST FAIL: " + err.Error())
			os.Exit(2)
		}
		fileLog("ENVTEST OK")
		os.Exit(0)
	}

	// 开发期自检：看看 appid 能不能认出来、窗口能不能找到
	if len(os.Args) > 1 && os.Args[1] == "--diag" {
		headless = true
		openLogFile()
		id := readAppid()
		fileLog("diag: 缓存 appid = " + id)
		if id == "" {
			t0 := time.Now()
			id = scanAppid()
			fileLog(fmt.Sprintf("diag: 扫描得到 appid = %q（%.1fs）", id, time.Since(t0).Seconds()))
		}
		fileLog(fmt.Sprintf("diag: 快捷方式 = %q", findShortcut(id)))
		wins := findMiniappWindows()
		fileLog(fmt.Sprintf("diag: 小程序窗口 %d 个 %v", len(wins), wins))
		os.Exit(0)
	}

	if len(os.Args) > 1 && os.Args[1] == "--selftest" {
		headless = true
		openLogFile()
		if err := initEnv(); err != nil {
			fileLog("SELFTEST INIT FAIL: " + err.Error())
			os.Exit(2)
		}
		if err := ensureDebugger(); err != nil {
			fileLog("SELFTEST DEBUGGER FAIL: " + err.Error())
			os.Exit(3)
		}
		reset := len(os.Args) > 2 && os.Args[2] == "--reset"
		if runAutoflow(runOpts{rounds: 1, retry: 8, reset: reset}) {
			fileLog("SELFTEST OK")
			os.Exit(0)
		}
		fileLog("SELFTEST NOT SOLVED")
		os.Exit(4)
	}

	// 自检「停止」这条链路：跑起来，等 autoflow 真的起来了，再自己按一次停止，
	// 然后看 node 进程死没死、busy 有没有复位。
	// 之前「按停止没效果」就是因为 busy 判断把 ID_STOP 一起拦掉了，肉眼又看不出来。
	if len(os.Args) > 1 && os.Args[1] == "--stoptest" {
		headless = true
		openLogFile()
		headlessRounds = 1
		headlessRetry = 1
		go runFlow()
		// 等 flowProc 出现（前面要走解包 / 起调试器 / 连小程序几段）
		pid := 0
		for i := 0; i < 60; i++ {
			time.Sleep(1 * time.Second)
			if flowProc != nil && flowProc.pid != 0 {
				pid = flowProc.pid
				break
			}
		}
		fileLog(fmt.Sprintf("STOPTEST: 停止前 flowProc.pid=%d", pid))
		t0 := time.Now()
		stopFlow()
		time.Sleep(2 * time.Second)
		alive := false
		if pid != 0 {
			out, _ := exec.Command("tasklist", "/FI", fmt.Sprintf("PID eq %d", pid), "/NH").Output()
			alive = strings.Contains(string(out), strconv.Itoa(pid))
		}
		fileLog(fmt.Sprintf("STOPTEST: 2 秒后 node 还活着 = %v（期望 false），停止耗时 %.1fs",
			alive, time.Since(t0).Seconds()))
		time.Sleep(1200 * time.Millisecond)
		fileLog(fmt.Sprintf("STOPTEST: busy 已复位 = %v（期望 true）", !busy))
		os.Exit(0)
	}

	// 无界面跑一遍完整流程（含重启小程序、重起调试器这些自愈动作），
	// 结果全写进 logs/gui.log。排查用，不用盯着窗口点按钮。
	// --run 3       最多判负重开 3 次（不带参数用默认值 8）
	// --run 3 5     再限定只打 5 局（不带第二个参数 = 一直过下去）
	if len(os.Args) > 1 && os.Args[1] == "--run" {
		headless = true
		openLogFile()
		if len(os.Args) > 2 {
			if n, err := strconv.Atoi(os.Args[2]); err == nil {
				headlessRetry = n
			}
		}
		if len(os.Args) > 3 {
			if n, err := strconv.Atoi(os.Args[3]); err == nil && n > 0 {
				headlessRounds = n
			}
		}
		runFlow()
		os.Exit(0)
	}

	openLogFile()

	// 开发期看版式用：--shot=out.png，渲染一帧后退出
	// --shotlive=out.png 则是一模一样地渲染，但**不塞演示内容**，
	// 用来截「真实运行到一半的界面」（日志、状态、进度都是真的）
	for _, a := range os.Args[1:] {
		switch {
		case strings.HasPrefix(a, "--shot="):
			shotPath = strings.TrimPrefix(a, "--shot=")
		case strings.HasPrefix(a, "--shotlive="):
			shotPath = strings.TrimPrefix(a, "--shotlive=")
			shotLive = true
		case strings.HasPrefix(a, "--scrolltest="):
			scrollTest = true
			scrollPath = strings.TrimPrefix(a, "--scrolltest=")
		}
	}

	if dpi, _, _ := pGetDpiForSystem.Call(); dpi > 0 {
		uiScale = float64(dpi) / 96.0
	}

	fontTitle = mkFont(26, 600)
	fontSub = mkFont(12, 400)
	fontBase = mkFont(13, 400)
	fontSmall = mkFont(11, 400)
	fontLabel = mkFont(13, 600)
	fontBig = mkFont(15, 600)
	fontLog = mkFont(12, 400)
	fontBtn = mkFont(14, 600)

	brBg = mkBrush(colBg)
	brWhite = mkBrush(colWhite)
	brAccent = mkBrush(colAccent)
	brAccentD = mkBrush(colAccentD)
	brLine = mkBrush(colLine)
	brDisable = mkBrush(colDisable)
	brTrack = mkBrush(colTrack)
	penLine = mkPen(colLine, 1)
	penWhite2 = mkPen(colWhite, 2)
	pNull, _, _ := pGetStockObject.Call(8) // NULL_PEN
	penNull = pNull

	icc := initCommonControlsEx{dwSize: uint32(unsafe.Sizeof(initCommonControlsEx{})), dwICC: ICC_UPDOWN_CLASS}
	pInitCommonControlsEx.Call(uintptr(unsafe.Pointer(&icc)))

	hInst, _, _ := pGetModuleHandleW.Call(0)
	cursor, _, _ := pLoadCursorW.Call(0, IDC_ARROW)

	clsName := u16("SheepGetGui")
	wc := wndClassExW{
		cbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
		lpfnWndProc:   syscall.NewCallback(wndProc),
		hInstance:     syscall.Handle(hInst),
		hCursor:       syscall.Handle(cursor),
		hbrBackground: 0,
		lpszClassName: clsName,
	}
	pRegisterClassExW.Call(uintptr(unsafe.Pointer(&wc)))

	style := uintptr(WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX)
	cr := rect{0, 0, S(CLIENT_W), S(CLIENT_H)}
	pAdjustWindowRect.Call(uintptr(unsafe.Pointer(&cr)), style, 0, 0)
	winW := cr.Right - cr.Left
	winH := cr.Bottom - cr.Top

	sw, _, _ := pGetSystemMetrics.Call(0)
	sh, _, _ := pGetSystemMetrics.Call(1)
	x := (int32(sw) - winW) / 2
	y := (int32(sh) - winH) / 2
	if y < 0 {
		y = 0
	}

	hwnd, _, _ := pCreateWindowExW.Call(0,
		uintptr(unsafe.Pointer(clsName)), uintptr(unsafe.Pointer(u16("羊羊一键过关"))),
		style, uintptr(x), uintptr(y), uintptr(winW), uintptr(winH), 0, 0, hInst, 0)
	hMain = syscall.Handle(hwnd)
	pShowWindow.Call(hwnd, SW_SHOW)
	pUpdateWindow.Call(hwnd)
	pSetTimer.Call(hwnd, TIMER_PUMP, 80, 0)
	if shotPath != "" {
		// 真实截图要给它几秒把日志、状态跑出来
		delay := uintptr(800)
		if shotLive {
			delay = 7000
		}
		pSetTimer.Call(hwnd, TIMER_SHOT, delay, 0)
	}
	if scrollTest {
		pSetTimer.Call(hwnd, TIMER_SCROLL, 600, 0)
	}

	var ms msg
	for {
		r, _, _ := pGetMessageW.Call(uintptr(unsafe.Pointer(&ms)), 0, 0, 0)
		if int32(r) <= 0 {
			break
		}
		pTranslateMessage.Call(uintptr(unsafe.Pointer(&ms)))
		pDispatchMessageW.Call(uintptr(unsafe.Pointer(&ms)))
	}
}

func mkFont(px int32, weight int32) syscall.Handle {
	h, _, _ := pCreateFontW.Call(neg(S(px)), 0, 0, 0, uintptr(weight), 0, 0, 0,
		134, 0, 0, 0, 0, uintptr(unsafe.Pointer(u16("Microsoft YaHei UI"))))
	return syscall.Handle(h)
}

func mkBrush(col uintptr) uintptr {
	b, _, _ := pCreateSolidBrush.Call(col)
	return b
}

func mkPen(col uintptr, w int32) uintptr {
	p, _, _ := pCreatePen.Call(PS_SOLID, uintptr(S(w)), col)
	return p
}

func msgBox(text string, flags uintptr) {
	pMessageBoxW.Call(uintptr(hMain), uintptr(unsafe.Pointer(u16(text))), uintptr(unsafe.Pointer(u16("羊羊一键过关"))), flags)
}

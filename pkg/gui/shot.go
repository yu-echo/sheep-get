//go:build windows

package main

// 界面自渲染成 PNG —— 开发期用来看版式。
//
// 为什么不用外部截图工具：PrintWindow 会向目标窗口同步投递 WM_PRINT，目标
// 一旦卡在别处，截图进程和 GUI 会一起挂死；从屏幕 DC 上 BitBlt 又依赖桌面
// 真的在渲染。这里改成让窗口自己把客户区画进内存 DC（同进程、同线程），
// 既不碰屏幕也不会互相卡。
//
// 像素直接从 CreateDIBSection 的那块内存读，绕开 GetDIBits
// （它要求位图不能选在 DC 里，实际用起来经常返回 0 行）。
//
// 用法：羊羊一键过关.exe --shot=out.png

import (
	"fmt"
	"image"
	"image/color"
	"image/png"
	"os"
	"syscall"
	"unsafe"
)

var shotPath string

// seedDemo 给自渲染截图填一点内容，免得截出来是空界面
func seedDemo() {
	setStatus("第 2/5 局 · 求解中 · 267 张牌")
	setProgress(612)
	setText(hPct, "61%")
	for _, s := range []string{
		"== 羊了个羊 自动过关 ==",
		"调试端口已在监听，复用现有实例。",
		"局面：第 100023 关 · 棋盘 267 张 · 卡槽 0 张",
		"开始点击，共 267 步…",
	} {
		logLine(s)
	}
	// 进度行是原地刷新的：连着来 5 条，日志区里只应该留下一行
	for i := 0; i < 5; i++ {
		logTick(fmt.Sprintf("方案计算中 %ds / 60s · 已找出 %d/267", i*7, 120+i*9))
	}
	logLine("本轮：点了 267 步，剩 0 张，已通关 ✓")
	flushLog()
}

type bmiHeader struct {
	BiSize          uint32
	BiWidth         int32
	BiHeight        int32
	BiPlanes        uint16
	BiBitCount      uint16
	BiCompression   uint32
	BiSizeImage     uint32
	BiXPelsPerMeter int32
	BiYPelsPerMeter int32
	BiClrUsed       uint32
	BiClrImportant  uint32
}

type bmi struct {
	Header bmiHeader
	Colors [4]uint32
}

// dumpLayout 把每个子控件的实测位置打进日志，用来对照代码里的坐标
func dumpLayout(hwnd syscall.Handle) {
	var cr rect
	pGetClientRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&cr)))
	fileLog(fmt.Sprintf("LAYOUT 客户区 %dx%d 缩放 %.3f",
		cr.Right-cr.Left, cr.Bottom-cr.Top, uiScale))
	cb := syscall.NewCallback(func(ch uintptr, _ uintptr) uintptr {
		var r rect
		pGetWindowRect.Call(ch, uintptr(unsafe.Pointer(&r)))
		pt := [2]point{{r.Left, r.Top}, {r.Right, r.Bottom}}
		pMapWindowPoints.Call(0, uintptr(hwnd), uintptr(unsafe.Pointer(&pt[0])), 2)
		fileLog(fmt.Sprintf("  %-20s x=%d y=%d w=%d h=%d  %q",
			getClass(syscall.Handle(ch)), pt[0].X, pt[0].Y,
			pt[1].X-pt[0].X, pt[1].Y-pt[0].Y, getText(syscall.Handle(ch))))
		return 1
	})
	pEnumChildWindows.Call(uintptr(hwnd), cb, 0)
}

func getClass(h syscall.Handle) string {
	buf := make([]uint16, 128)
	n, _, _ := pGetClassNameW.Call(uintptr(h), uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	return syscall.UTF16ToString(buf[:n])
}
func snapClient(hwnd syscall.Handle, path string) error {
	var cr rect
	pGetClientRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&cr)))
	w, h := cr.Right-cr.Left, cr.Bottom-cr.Top
	if w <= 0 || h <= 0 {
		return fmt.Errorf("客户区尺寸异常 %dx%d", w, h)
	}

	hdcWin, _, _ := pGetDC.Call(uintptr(hwnd))
	if hdcWin == 0 {
		return fmt.Errorf("GetDC 失败")
	}
	defer pReleaseDC.Call(uintptr(hwnd), hdcWin)

	hdcMem, _, _ := pCreateCompatDC.Call(hdcWin)
	if hdcMem == 0 {
		return fmt.Errorf("CreateCompatibleDC 失败")
	}
	defer pDeleteDC.Call(hdcMem)

	// 32 位、自上而下（BiHeight 取负数）的 DIB，像素内存我们自己拿着
	bi := bmi{}
	bi.Header.BiSize = uint32(unsafe.Sizeof(bi.Header))
	bi.Header.BiWidth = w
	bi.Header.BiHeight = -h
	bi.Header.BiPlanes = 1
	bi.Header.BiBitCount = 32
	bi.Header.BiCompression = 0 // BI_RGB

	var bits unsafe.Pointer
	hbm, _, _ := pCreateDIBSection.Call(hdcWin, uintptr(unsafe.Pointer(&bi)), 0,
		uintptr(unsafe.Pointer(&bits)), 0, 0)
	if hbm == 0 || bits == nil {
		return fmt.Errorf("CreateDIBSection 失败")
	}
	defer pDeleteObject.Call(hbm)

	old, _, _ := pSelectObject.Call(hdcMem, hbm)
	defer pSelectObject.Call(hdcMem, old)

	// 先铺底色，再让窗口自己画客户区、让子控件自己画
	gdiFill(syscall.Handle(hdcMem), rect{0, 0, w, h}, brBg, penNull, 0)
	send(hwnd, WM_PRINT, hdcMem, PRF_CLIENT|PRF_CHILDREN|PRF_ERASEBKGND)

	// GDI 的绘制调用是批量提交的，取像素前必须刷一次，否则读到的是旧内容
	pGdiFlush.Call()

	src := unsafe.Slice((*byte)(bits), int(w)*int(h)*4)
	img := image.NewNRGBA(image.Rect(0, 0, int(w), int(h)))
	for y := 0; y < int(h); y++ {
		for x := 0; x < int(w); x++ {
			i := (y*int(w) + x) * 4
			img.SetNRGBA(x, y, color.NRGBA{R: src[i+2], G: src[i+1], B: src[i], A: 255})
		}
	}

	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	if err := png.Encode(f, img); err != nil {
		return err
	}
	return nil
}

// shotLive 为 true 时不塞演示内容，截的就是真实运行中的界面
var shotLive bool

/* fillLongLog 灌一大段够滚的日志，用来复现「滚动叠字」。
 * 故意做成中文长行 —— 长行会软换行，软换行正好是 tick 行改写起点取错、
 * 以及 EDIT 增量重画出问题的触发条件。 */
func fillLongLog() {
	setStatus("第 3/7 局 · 已点 128/267 · 棋盘 139 张 · 卡槽 2 张")
	setProgress(479)
	setText(hPct, "47%")
	for i := 0; i < 60; i++ {
		logLine(fmt.Sprintf("第 %d 步：卡片 2-%d-%d 点下后已进卡槽，卡槽里现在有 %d 张未消除的牌，等三消动画播完再继续下一步",
			i*4, i%7+1, i%5+3, i%6+1))
	}
	logTick("方案计算中 213s / 240s · 已铺 250/318")
	logTick("方案计算中 221s / 240s · 已铺 258/318")
	logTick("方案计算中 233s / 240s · 已铺 262/318")
	flushLog()
}

/* snapScreen 从**桌面** DC 抓窗口那块的真实像素。
 *
 * 跟 snapClient 不是一回事：snapClient 是让窗口自己 WM_PRINT 一遍，画出来的
 * 永远是「应该长什么样」；而「滚动叠字」是增量重画留下的脏像素，只存在于屏幕上。
 * 要验证这类问题只能从屏幕抓。 */
func snapScreen(hwnd syscall.Handle, path string) error {
	var wr rect
	if r, _, _ := pGetWindowRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&wr))); r == 0 {
		return fmt.Errorf("GetWindowRect 失败")
	}
	// 只抓客户区，跳过标题栏
	var cr rect
	pGetClientRect.Call(uintptr(hwnd), uintptr(unsafe.Pointer(&cr)))
	pt := [2]point{{cr.Left, cr.Top}, {cr.Right, cr.Bottom}}
	pMapWindowPoints.Call(uintptr(hwnd), 0, uintptr(unsafe.Pointer(&pt[0])), 2)
	x0, y0 := pt[0].X, pt[0].Y
	w, h := pt[1].X-pt[0].X, pt[1].Y-pt[0].Y
	if w <= 0 || h <= 0 {
		return fmt.Errorf("客户区尺寸异常 %dx%d", w, h)
	}

	hdcScreen, _, _ := pGetDC.Call(0) // 整个桌面
	if hdcScreen == 0 {
		return fmt.Errorf("GetDC(桌面) 失败")
	}
	defer pReleaseDC.Call(0, hdcScreen)

	hdcMem, _, _ := pCreateCompatDC.Call(hdcScreen)
	if hdcMem == 0 {
		return fmt.Errorf("CreateCompatibleDC 失败")
	}
	defer pDeleteDC.Call(hdcMem)

	bi := bmi{}
	bi.Header.BiSize = uint32(unsafe.Sizeof(bi.Header))
	bi.Header.BiWidth = w
	bi.Header.BiHeight = -h
	bi.Header.BiPlanes = 1
	bi.Header.BiBitCount = 32
	bi.Header.BiCompression = 0

	var bits unsafe.Pointer
	hbm, _, _ := pCreateDIBSection.Call(hdcScreen, uintptr(unsafe.Pointer(&bi)), 0,
		uintptr(unsafe.Pointer(&bits)), 0, 0)
	if hbm == 0 || bits == nil {
		return fmt.Errorf("CreateDIBSection 失败")
	}
	defer pDeleteObject.Call(hbm)

	old, _, _ := pSelectObject.Call(hdcMem, hbm)
	defer pSelectObject.Call(hdcMem, old)

	if r, _, _ := pBitBlt.Call(uintptr(hdcMem), 0, 0, uintptr(w), uintptr(h),
		hdcScreen, uintptr(x0), uintptr(y0), SRCCOPY); r == 0 {
		return fmt.Errorf("BitBlt 失败")
	}
	pGdiFlush.Call()

	src := unsafe.Slice((*byte)(bits), int(w)*int(h)*4)
	img := image.NewNRGBA(image.Rect(0, 0, int(w), int(h)))
	for y := 0; y < int(h); y++ {
		for x := 0; x < int(w); x++ {
			i := (y*int(w) + x) * 4
			img.SetNRGBA(x, y, color.NRGBA{R: src[i+2], G: src[i+1], B: src[i], A: 255})
		}
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	return png.Encode(f, img)
}

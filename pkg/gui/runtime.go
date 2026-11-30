//go:build windows

package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	CDP_PORT = 16200
)

type osProcess struct {
	mu   sync.Mutex
	cmd  *exec.Cmd
	pid  int
	dead bool
}

func (p *osProcess) kill() {
	if p == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.dead || p.pid == 0 {
		return
	}
	p.dead = true
	// node 会再拉起子进程（frida / 求解器 exe），整棵树一起杀
	c := exec.Command("taskkill", "/PID", fmt.Sprint(p.pid), "/T", "/F")
	c.SysProcAttr = hideWindow()
	_ = c.Run()
	if p.cmd != nil && p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
	}
}

var (
	dbgProc  *osProcess
	dbgMu    sync.Mutex
	flowProc *osProcess
	logFile  *os.File
	headless bool
)
/* ---------------- 日志 ---------------- */

func openLogFile() {
	dir := filepath.Join(localAppDir(), "logs")
	_ = os.MkdirAll(dir, 0755)
	f, err := os.OpenFile(filepath.Join(dir, "gui.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0644)
	if err == nil {
		logFile = f
	}
}

// writeLogLine 往日志文件里写一整行（调用方负责带时间戳）。
// 无窗口的模式（--diag / --selftest）没有日志区可写，只落文件。
func writeLogLine(line string) {
	if logFile == nil {
		return
	}
	_, _ = logFile.WriteString(line + "\r\n")
	_ = logFile.Sync()
}

func fileLog(s string) {
	writeLogLine(stamp() + " " + s)
}

/* ---------------- payload ---------------- */

func exeDir() string {
	p, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(p)
}

// appVersion 用内嵌 payload 的哈希当前 8 位当版本号：
// 脚本一改、重新打包，解包目录就自动换新的，不用手工维护版本常量。
func appVersion() string {
	if len(payloadZip) == 0 {
		return "dev"
	}
	sum := sha256.Sum256(payloadZip)
	return hex.EncodeToString(sum[:4])
}

/* 解包目录：**优先放 exe 旁边**。
 *
 * 原来一律丢 %LOCALAPPDATA%\sheep-get\<版本>\，用户既不知道跑出来的 240MB 去哪了，
 * 也不方便拷走或清理。现在默认 <exe 目录>\sheep-get\<版本>\，就在眼皮底下。
 *
 * exe 放在只读位置（Program Files、只读 U 盘、某些网盘目录）时创建会失败 ——
 * 那就退回 LOCALAPPDATA，别因为写不进去整个跑不起来。
 * 开发态（SHEEPGET_PAYLOAD 指向源码目录）仍然用 LOCALAPPDATA，免得在 go run 的
 * 临时目录旁边留一堆东西。
 *
 * 结果缓存一次：这个函数被日志、解包、node 查找反复调用，每次都试写太浪费。
 */
var (
	appDirOnce   sync.Once
	appDirChosen string
	appDirTemp   bool // 是否退回了 LOCALAPPDATA
)

func localAppDir() string {
	appDirOnce.Do(func() {
		v := appVersion()
		if os.Getenv("SHEEPGET_PAYLOAD") == "" {
			beside := filepath.Join(exeDir(), "sheep-get", v)
			if err := os.MkdirAll(beside, 0755); err == nil {
				// MkdirAll 成功不代表能写（只读挂载点就是这样），真写一个探针文件
				probe := filepath.Join(beside, ".writetest")
				if e := os.WriteFile(probe, []byte("1"), 0644); e == nil {
					_ = os.Remove(probe)
					appDirChosen = beside
					return
				}
			}
			appDirTemp = true
		}
		base := os.Getenv("LOCALAPPDATA")
		if base == "" {
			base = os.TempDir()
		}
		appDirChosen = filepath.Join(base, "sheep-get", v)
	})
	return appDirChosen
}

// 解析运行时目录：优先用 exe 同级的 payload（开发态），否则解包内嵌 zip
func resolveAppDir() (string, error) {
	// 排查/开发用：直接指向源码里的 pkg/payload，省掉「改一行脚本就要重打 148MB zip」。
	// 只影响当前进程，正式交付还是走内嵌 zip。
	if p := os.Getenv("SHEEPGET_PAYLOAD"); p != "" {
		if st, err := os.Stat(filepath.Join(p, "app", "autoflow.mjs")); err == nil && !st.IsDir() {
			return p, nil
		}
		return "", fmt.Errorf("SHEEPGET_PAYLOAD 指向的目录里没有 app/autoflow.mjs: %s", p)
	}
	side := filepath.Join(exeDir(), "payload")
	if st, err := os.Stat(filepath.Join(side, "app", "autoflow.mjs")); err == nil && !st.IsDir() {
		return side, nil
	}
	if len(payloadZip) == 0 {
		return "", fmt.Errorf("找不到 payload 目录，且本程序没有内嵌资源")
	}
	dst := localAppDir()
	marker := filepath.Join(dst, ".ok-"+appVersion())
	if _, err := os.Stat(filepath.Join(dst, "app", "autoflow.mjs")); err == nil {
		if _, err2 := os.Stat(marker); err2 == nil {
			return dst, nil
		}
	}
	logLine("首次运行，正在解包内置组件（约 240 MB，只需一次）…")
	setStatus("正在解包内置组件…")
	if err := extractZip(payloadZip, dst); err != nil {
		return "", fmt.Errorf("解包失败: %v", err)
	}
	_ = os.WriteFile(marker, []byte("ok"), 0644)
	logLine("解包完成 -> " + dst)
	return dst, nil
}

func extractZip(data []byte, dst string) error {
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}
	_ = os.MkdirAll(dst, 0755)
	total := len(r.File)
	for i, f := range r.File {
		if i%500 == 0 {
			setStatus(fmt.Sprintf("正在解包内置组件… %d/%d", i, total))
		}
		name := filepath.Join(dst, filepath.FromSlash(f.Name))
		if f.FileInfo().IsDir() {
			_ = os.MkdirAll(name, 0755)
			continue
		}
		if err := os.MkdirAll(filepath.Dir(name), 0755); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		out, err := os.OpenFile(name, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0755)
		if err != nil {
			rc.Close()
			return err
		}
		_, err = io.Copy(out, rc)
		out.Close()
		rc.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

/* ---------------- node ---------------- */

func findNode() string {
	/* 顺序讲究：
	 *   1) 内嵌的那份 node —— payload 解包到 appDir\node\node.exe。
	 *      放最前面，免得用户机器上装了个 18/20 的旧 node，PATH 里那个先被找到，
	 *      然后 tsx 报一堆语法错，看着像程序坏了。
	 *   2) exe 同级 —— 想换版本就丢一个 node.exe 在 exe 旁边。
	 *   3) PATH / 常见安装位置 —— 老版本没内嵌 node 时的兜底。
	 */
	cands := []string{
		filepath.Join(appDir, "node", "node.exe"),
		filepath.Join(exeDir(), "node", "node.exe"),
		filepath.Join(exeDir(), "node.exe"),
	}
	if p, err := exec.LookPath("node"); err == nil {
		cands = append(cands, p)
	}
	cands = append(cands,
		`C:\nvm4w\nodejs\node.exe`,
		`C:\Program Files\nodejs\node.exe`,
	)
	for _, c := range cands {
		if c == "" {
			continue
		}
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func portOpen(port int) bool {
	c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", port), 400*time.Millisecond)
	if err != nil {
		return false
	}
	c.Close()
	return true
}

/* ---------------- 调试器 ---------------- */

// 启动阶段就会先把调试器拉起来，用户点「开始过关」时可能还在起，
// 加把锁让两边排好队，别起出两个实例
var ensureDbgMu sync.Mutex

func ensureDebugger() error {
	ensureDbgMu.Lock()
	defer ensureDbgMu.Unlock()
	if portOpen(CDP_PORT) {
		logLine("调试端口已在监听，复用现有实例。")
		return nil
	}
	cli := filepath.Join(appDir, "WMPFDebugger", "node_modules", "tsx", "dist", "cli.mjs")
	entry := filepath.Join(appDir, "WMPFDebugger", "src", "index.ts")
	if _, err := os.Stat(cli); err != nil {
		return fmt.Errorf("缺少调试器组件: %v", err)
	}
	cmd := exec.Command(nodeExe, cli, entry, "--cdp-port", fmt.Sprint(CDP_PORT))
	cmd.Dir = filepath.Join(appDir, "WMPFDebugger")
	cmd.SysProcAttr = hideWindow()
	pr, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("启动调试器失败: %v", err)
	}
	p := &osProcess{cmd: cmd, pid: cmd.Process.Pid}
	dbgMu.Lock()
	dbgProc = p
	dbgMu.Unlock()

	go func() {
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for sc.Scan() {
			t := sc.Text()
			switch {
			case strings.Contains(t, "miniapp client connected"):
				// 小程序接进来了：这是最靠谱的成功信号，比另起进程去探测快得多
				notifyMiniappUp()
				logLine("[调试器] 小程序已接入调试通道")
			case strings.Contains(t, "script loaded"):
				// 这行带 attach 到的 pid 和 WMPF 版本。以前把它过滤掉了，
				// 出问题时根本看不出「钩子挂到哪个进程、挂没挂上」。
				logLine("[调试器] " + t)
			case strings.Contains(t, "hook scene condition"):
				logLine("[调试器] 已放行本次启动入口（scene 改写为 1101）")
			case strings.Contains(t, "proxy server running"),
				strings.Contains(t, "waiting for miniapp"):
				logLine("[调试器] " + t)
			case strings.HasPrefix(t, "Error"), strings.Contains(t, "failed"),
				strings.Contains(t, "config not found"):
				logLine("[调试器] ✗ " + t)
			}
		}
	}()

	logLine("正在启动调试器…")
	for i := 0; i < 100; i++ {
		if portOpen(CDP_PORT) {
			logLine("调试器就绪（端口 " + fmt.Sprint(CDP_PORT) + "）")
			return nil
		}
		time.Sleep(200 * time.Millisecond)
	}
	return fmt.Errorf("调试器 20 秒内没起来")
}

/* ---------------- 环境 ---------------- */

func initEnv() error {
	setStatus("正在检查运行环境…")
	dir, err := resolveAppDir()
	if err != nil {
		setStatus("环境异常")
		logLine("✗ " + err.Error())
		return err
	}
	appDir = dir
	nodeExe = findNode()
	if appDirTemp {
		logLine("exe 所在目录写不进去（只读 / 没权限），改放到 " + appDir)
	}
	logLine("运行目录: " + appDir)
	if nodeExe == "" {
		setStatus("找不到 node")
		logLine("✗ 找不到 node.exe：内置那份没解出来，也没在系统里找到。重新解包一次，或把 node.exe 放到本程序同级目录")
		return fmt.Errorf("找不到 node.exe。\n\n内置的那份没解出来，也没在系统里找到。\n重新运行一次让程序重新解包，\n或把 node.exe 放到本程序所在目录。")
	}
	logLine("node: " + nodeExe)
	return nil
}

/* ---------------- 流程 ---------------- */

// 一次运行的参数。界面上已经没有设置项了 —— 点「开始」就是一直过下去，
// 所以 rounds 默认 0；只有无界面自检（--run / --selftest）才会指定具体局数。
type runOpts struct {
	rounds int  // 通关局数上限，0 = 一直过下去
	retry  int  // 卡关重开次数（算不出来 → 放弃挑战换一副新牌）
	reset  bool // 先重开本关
}

func readOpts() runOpts {
	// 界面上没有输入框了，默认全自动：一直过关、最多换 8 副牌
	o := runOpts{rounds: 0, retry: 8}
	if headless {
		// 无界面模式用命令行给的（--run [换牌次数] [连打局数]）
		o.retry = headlessRetry
		o.rounds = headlessRounds
	}
	return o
}

// 无界面（--run）时的「卡关换牌」次数。只在 headless 下生效。
var headlessRetry = 8

// 无界面（--run N M）时的连打局数。0 = 一直过下去。
var headlessRounds = 0

func runFlow() {
	if busy {
		return
	}
	o := readOpts()
	setBusy(true)
	defer setBusy(false)
	atomic.StoreInt32(&stopRequested, 0)

	// 节流按「一次点击」算：用户自己点了一次「开始过关」就是想再试一次，
	// 允许重启一次小程序；但这一次点击里的所有轮次共用这个额度，不会连环重开。
	restartedThisRun = false

	setStatus("正在准备…")
	logLine("")
	logLine("========== 开始 ==========")
	goal := "一直过关（点「停止」才停）"
	if o.rounds > 0 {
		goal = fmt.Sprintf("连续 %d 局", o.rounds)
	}
	logLine(fmt.Sprintf("设置：%s · 算不出来最多换 %d 副牌%s", goal, o.retry, map[bool]string{true: " · 先重开本关", false: ""}[o.reset]))

	if appDir == "" {
		if err := initEnv(); err != nil {
			msgBox(err.Error(), MB_ICONERROR|MB_OK)
			return
		}
	}

	if err := ensureDebugger(); err != nil {
		setStatus("调试器启动失败")
		logLine("✗ " + err.Error())
		msgBox(err.Error()+"\n\n如果小游戏已经开着，请关掉它再从微信重新打开（注入只在小程序启动那一刻生效）。", MB_ICONERROR|MB_OK)
		return
	}
	if stoppedByUser() {
		setStatus("已停止")
		logLine("已按停止")
		return
	}

	// 注入只在小程序「加载那一刻」生效：如果《羊了个羊》是在调试器起来之前
	// 打开的，怎么等都等不到。先探一下，探不到就关掉重开一次。
	setStatus("检查小程序…")
	if gameReady() {
		logLine("小程序已连上调试通道")
	} else {
		restartMiniapp(false)
	}

	/* 外层循环：autoflow 自己会一直过关，只有「它自己退了」才回到这里。
	 * 退出来的原因多半是环境坏了（注入掉了 / 点不动了 / 卡死了），
	 * 这种情况把小程序关掉重开一次就能回到干净状态，接着打 —— 用户点的是
	 * 「开始」，不是「开始一次」。 */
	for attempt := 1; ; attempt++ {
		if stoppedByUser() {
			setStatus("已停止")
			logLine("========== 已按停止 ==========")
			return
		}
		ok := runWithSwaps(o)
		if stoppedByUser() {
			setStatus("已停止")
			logLine("========== 已按停止 ==========")
			return
		}
		/* 有限局数模式（--run N M / --selftest 那条路）打完就收工。
		 * 界面上的「开始」是 rounds=0，永远走不到这支。 */
		if ok && o.rounds > 0 {
			setStatus("通关 ✓")
			return
		}
		if attempt >= maxRunAttempts {
			logLine(fmt.Sprintf("已经连着重启了 %d 次都没能继续，先停在这儿", maxRunAttempts))
			setStatus("重启太多次，已停")
			return
		}
		reason := lastFinishReason
		logLine(fmt.Sprintf("这一轮结束了（%s）→ 重启小程序接着打（第 %d 次自动重启）", reasonText(reason), attempt))
		setStatus("重启小程序 · 接着打")
		if !restartMiniapp(true) {
			// 重开不起来只能等用户手动点开，别在这儿死循环
			setStatus("请手动点开小程序")
			return
		}
		time.Sleep(2 * time.Second)
	}
}

// 外层自动重启的次数上限。正常情况下 autoflow 自己会一直打，
// 走不到这里；真的一直失败就是环境有问题，别无限重启折腾用户。
const maxRunAttempts = 12

func reasonText(r string) string {
	switch r {
	case "":
		return "正常结束"
	case "needRestart":
		return "局面点不动了"
	case "stuck":
		return "卡在结算界面"
	case "not-in-game":
		return "掉出了牌局"
	case "unsolvable":
		return "这副牌算不出来"
	case "dirty-slot":
		return "卡槽残留清不掉"
	case "same-dead-board":
		return "换了几次还是同一副死牌"
	case "cannot-continue":
		return "进不去下一局"
	case "exception":
		return "脚本异常"
	}
	return r
}

/* 换牌重试 —— 默认不启用。
 *
 * 实测结论：能换牌的只有「重启小程序」，「放弃挑战」换不动（三次同指纹）。
 * 但重启一次要十几秒，重开后又得重打第 1 关，对「同一副牌反复重试」没有帮助，
 * 所以按用户要求默认关掉：算不出来就直接判负重开本关，不折腾小程序。
 * 想启用把 useBoardSwap 改成 true 即可。
 */
const useBoardSwap = false

// 返回 true 表示「这一轮按设置打完了（通关）」，false 表示中途退出来了。
// runFlow 用它决定是收工还是重启小程序接着打。
func runWithSwaps(o runOpts) bool {
	if !useBoardSwap {
		return runAutoflow(o)
	}
	// maxSwaps 是「判负重开本关几次」。
	// 每次换牌要关一次小程序再重开（十秒级）+ 重打第 1 关，别让它无限循环。
	maxSwaps := o.retry
	if maxSwaps < 0 {
		maxSwaps = 0
	}
	if maxSwaps > 10 {
		maxSwaps = 10
	}
	if maxSwaps == 0 {
		// 用户明确不想换牌：跑一轮就收
		lastFinishReason = ""
		return runAutoflow(o)
	}
	for swap := 0; ; swap++ {
		lastFinishReason = ""
		if runAutoflow(o) {
			return true
		}
		if lastFinishReason != "needNewBoard" {
			return false
		}
		if swap >= maxSwaps {
			logLine(fmt.Sprintf("已经重启换过 %d 次牌，都没换出算得出来的 —— 先停在这儿。", maxSwaps))
			logLine("这类 267 张、15 种类型、卡槽只有 7 格的关卡，基本要靠「移出」道具才过得去。")
			setStatus("换牌次数用完")
			return false
		}
		logLine(fmt.Sprintf("换一副新牌（第 %d/%d 次）：重启小程序重新洗牌…", swap+1, maxSwaps))
		setStatus("正在重启小程序换牌")
		if !restartMiniapp(true) {
			return false
		}
	}
}

// 本轮是否已经自动重启过小程序。注入进不去是环境问题，反复开关只会让屏幕一直闪，
// 所以一次运行最多替用户重启一次，剩下的交给日志提示和手动操作。
var restartedThisRun bool

// restartMiniapp 关掉《羊了个羊》再打开，然后等它连上调试通道。
// force=true 用于「换一副新牌」：这条路上必须重启，不能被 restartedThisRun 拦住。
// 返回 true 表示已经连上。
func restartMiniapp(force bool) bool {
	if restartedThisRun && !force {
		logLine("本轮已经重启过一次小程序了，不再反复关它 —— 没连上就手动从微信里点开《羊了个羊》")
		return false
	}
	restartedThisRun = true

	// 关之前先清掉历史信号：上一轮「接进来过」的信号留着，
	// 这一轮会立刻误判成「重开就成功了」。
	drainMiniappUp()

	appid := readAppid()
	if appid == "" {
		appid = scanAppid()
		if appid != "" {
			saveAppid(appid)
			logLine("认出小程序 appid：" + appid)
		}
	}
	logLine("当前的小程序不是在调试器之后打开的，注入进不去 —— 关掉重开一次")
	if closeMiniapp() {
		logLine("已关闭《羊了个羊》")
		time.Sleep(1200 * time.Millisecond)
	} else {
		// 本来就没开，直接开就行
		logLine("没找到它的窗口，直接打开")
	}

	how, err := openMiniapp(appid)
	switch {
	case err != nil:
		logLine("✗ 自动重开失败：" + err.Error())
		logLine("请手动从微信重新打开《羊了个羊》，连上就会自动开始")
		setStatus("请手动重新打开小程序")
		return false
	case !waitMiniappWindow(7 * time.Second):
		// ShellExecute 成功了不代表微信真的开了
		logLine("自动重开没生效：" + how + " 被微信忽略了")
		logLine("请手动从微信点开《羊了个羊》（点一下就够），连上会自动开始")
		logLine("想以后全自动：在微信里右键这个小程序 → 添加到桌面，之后程序会直接点那个快捷方式")
		setStatus("请手动点开小程序")
		return false
	}

	logLine("已重新打开（" + how + "），等它连上…")
	setStatus("已重启小程序 · 等待连接")
	// 「窗口出现了」不等于「注入进去了」：真正确认要能读到牌局
	if waitConnected(12) {
		return true
	}

	/* 自愈一次：端口还占着但不通 —— 调试器进程僵在后台。
	 * 实测踩过：上一轮留下的调试器占着 16200，新连接一直超时，日志只有一句
	 * 「连不上调试端口」，用户只能自己去任务管理器里找进程。这里把占端口的
	 * 杀掉、重起一个再等一轮，比让人手动收拾强。 */
	if portOpen(CDP_PORT) {
		logLine("端口 " + fmt.Sprint(CDP_PORT) + " 还占着但不通 —— 杀掉重起调试器，再试一次")
		killPortOwner(CDP_PORT)
		time.Sleep(1500 * time.Millisecond)
		dbgMu.Lock()
		dbgProc = nil
		dbgMu.Unlock()
		if err := ensureDebugger(); err == nil {
			how2, err2 := openMiniapp(appid)
			if err2 == nil && waitMiniappWindow(7*time.Second) && waitConnected(10) {
				logLine("换了个调试器就连上了（" + how2 + "）")
				return true
			}
		}
	}

	// 连不上就不再折腾了：autoflow 那边会一直等着，用户随手点开一次就能接上
	logLine("重启后还是没连上 —— 注入没进去。手动从微信里点开《羊了个羊》，连上会自动开始")
	reportInjectionEnv()
	setStatus("请手动点开小程序")
	return false
}

// reportInjectionEnv 把和注入有关的版本信息打进日志。
// 这里的每一条都是排查时真正需要的：注入走的是「钩子 + 版本地址表」，
// 版本对不上、或者启动入口没被放行，表现出来的都是同一句「连不上」。
func reportInjectionEnv() {
	v := wmpfVersion()
	if v == "" {
		logLine("（没读到小程序运行时版本，微信可能装在非默认位置）")
	} else if debuggerKnowsVersion(v) {
		logLine("小程序运行时版本 " + v + "：调试器有对应的地址表")
	} else {
		logLine("✗ 小程序运行时版本 " + v + "，调试器没有对应的地址表 —— 注入必然失败")
		logLine("  这是微信自动更新换了小程序运行时导致的，只能把微信降回带地址表的版本")
	}
	logLine("  最靠谱的一步：微信托盘右键退出微信（小程序窗口全消失）→ 重开微信 → 点「开始过关」")
	logLine("  程序会自己打开小程序；日志里出现「已放行本次启动入口」就说明注入成功了")
}

// miniappUp 是「调试器报告小程序已经接进来」的信号。
// 用信号而不是反复起 node 进程去探测：一次探测要走完连接 + 12 个 contextId 的
// 试探，小程序没起来时要耗好几秒。12 轮等下来就是两分多钟，看着完全像卡死。
var miniappUp = make(chan struct{}, 8)

func notifyMiniappUp() {
	select {
	case miniappUp <- struct{}{}:
	default:
	}
}

// drainMiniappUp 清掉历史信号，免得上一轮留下的信号让这一轮误判为「已经连上」。
func drainMiniappUp() {
	for {
		select {
		case <-miniappUp:
		default:
			return
		}
	}
}

// waitConnected 等小程序接进调试通道。
// 先听调试器的信号（灵敏、几乎不耗时），等不到再老实探测几次兜底 ——
// 复用端口上已有的调试器实例时拿不到它的输出，只能靠探测。
func waitConnected(rounds int) bool {
	sel := time.NewTimer(time.Duration(rounds) * 3 * time.Second)
	defer sel.Stop()
	for {
		select {
		case <-miniappUp:
			if gameReady() {
				logLine("小程序已连上调试通道")
				return true
			}
		case <-sel.C:
			// 没等到信号：探测两轮，是真连上了还是彻底没戏就清楚了
			for i := 0; i < 2; i++ {
				logTick("还在等小程序连上调试通道…")
				if gameReady() {
					logLine("小程序已连上调试通道")
					return true
				}
				time.Sleep(2 * time.Second)
			}
			return false
		}
	}
}

// killPortOwner 按端口找监听进程并杀掉。
// 只在对局之外用：调试器进程如果还活着但绑错了宿主，它占着端口，
// 新的起不来、旧的就一直是坏的，得先把端口腾出来。
func killPortOwner(port int) {
	cmd := exec.Command("netstat", "-ano")
	cmd.SysProcAttr = hideWindow()
	out, err := cmd.Output()
	if err != nil {
		return
	}
	needle := fmt.Sprintf(":%d ", port)
	for _, line := range strings.Split(string(out), "\n") {
		if !strings.Contains(line, needle) || !strings.Contains(line, "LISTENING") {
			continue
		}
		f := strings.Fields(line)
		if len(f) == 0 {
			continue
		}
		pid := f[len(f)-1]
		c := exec.Command("taskkill", "/PID", pid, "/T", "/F")
		c.SysProcAttr = hideWindow()
		_ = c.Run()
	}
}

// 跑自动流程，返回是否通关
func runAutoflow(o runOpts) bool {
	args := []string{
		filepath.Join(appDir, "app", "autoflow.mjs"),
		"--json",
		fmt.Sprintf("--retry=%d", o.retry),
		fmt.Sprintf("--rounds=%d", o.rounds),
	}
	if o.reset {
		args = append(args, "--reset")
	}
	cmd := exec.Command(nodeExe, args...)
	cmd.Dir = filepath.Join(appDir, "app")
	cmd.SysProcAttr = hideWindow()
	// node 的 MaxListenersExceededWarning 之类纯噪音，别灌进日志区
	cmd.Env = append(os.Environ(), "NODE_NO_WARNINGS=1")
	pr, err := cmd.StdoutPipe()
	if err != nil {
		logLine("✗ " + err.Error())
		return false
	}
	cmd.Stderr = cmd.Stdout
	if err := cmd.Start(); err != nil {
		logLine("✗ 启动失败: " + err.Error())
		return false
	}
	fp := &osProcess{cmd: cmd, pid: cmd.Process.Pid}
	flowProc = fp

	sc := bufio.NewScanner(pr)
	sc.Buffer(make([]byte, 0, 256*1024), 8*1024*1024)
	win := false
	for sc.Scan() {
		if handleLine(sc.Text()) {
			win = true
		}
	}
	_ = cmd.Wait()
	flowProc = nil
	return win
}

type payload struct {
	T       string  `json:"t"`
	Level   string  `json:"level"`
	Msg     string  `json:"msg"`
	Clicked int     `json:"clicked"`
	Total   int     `json:"total"`
	Board   int     `json:"board"`
	Slot    int     `json:"slot"`
	Secs    float64 `json:"secs"`
	OK      bool    `json:"ok"`
	Reason  string  `json:"reason"`
	Cleared int     `json:"cleared"`
}

// 上一轮 autoflow 结束时给的原因。runWithSwaps 用它判断要不要重启换牌：
// autoflow 自己换不动牌（「放弃挑战」只是重开整轮），必须由这边重启小程序。
var lastFinishReason string

// 返回 true 表示这一轮通关
func handleLine(line string) bool {
	if !strings.HasPrefix(line, "@@P ") {
		if strings.TrimSpace(line) != "" {
			logLine(line)
		}
		return false
	}
	var p payload
	if err := json.Unmarshal([]byte(line[4:]), &p); err != nil {
		logLine(line)
		return false
	}
	switch p.T {
	case "log":
		prefix := ""
		switch p.Level {
		case "error":
			prefix = "✗ "
		case "warn":
			prefix = "! "
		}
		logLine(prefix + p.Msg)
		setStatus(p.Msg)
	case "tick":
		// 求解 / 等待连接这类持续几十秒的阶段：只占日志最后一行，数字变了改写它
		logTick(p.Msg)
	case "progress":
		pct := 0
		if p.Total > 0 {
			pct = p.Clicked * 1000 / p.Total
		}
		setProgress(pct)
		setText(hPct, fmt.Sprintf("%d%%", p.Clicked*100/max(1, p.Total)))
		setStatus(fmt.Sprintf("已点 %d/%d · 棋盘剩 %d · 卡槽 %d · %.0fs", p.Clicked, p.Total, p.Board, p.Slot, p.Secs))
	case "done":
		setProgress(0)
		setText(hPct, "")
		lastFinishReason = p.Reason
		if p.OK {
			lastFinishReason = ""
			if p.Cleared > 0 {
				setStatus(fmt.Sprintf("通关 ✓ 已完成 %d 局", p.Cleared))
			} else {
				setStatus("通关 ✓")
			}
			logLine("========== 通关 ✓ ==========")
			return true
		}
		switch p.Reason {
		case "needNewBoard":
			// 交给 runWithSwaps 去重启小程序重新洗牌，这里只报一声
			setStatus("这一副算不出来，准备换牌…")
			logLine("========== 这一副牌算不出来，换个新牌再试 ==========")
		case "unsolvable":
			setStatus("本关解不开（换牌次数用完）")
			logLine("========== 本关算不出来：换牌次数用完，接下来会自动重开继续 ==========")
		case "same-dead-board":
			setStatus("同一副死牌")
			logLine("========== 重开多次拿到的还是同一副牌：换个干净的小程序继续 ==========")
		case "not-in-game":
			setStatus("没找到牌局")
			logLine("========== 进不去牌局：准备重启小程序再进 ==========")
		case "dirty-slot":
			setStatus("卡槽里有残留")
			logLine("========== 卡槽残留清不掉：准备重启小程序 ==========")
		case "needRestart":
			setStatus("局面点不动了")
			logLine("========== 局面点不动了：准备重启小程序接着打 ==========")
		case "stuck":
			setStatus("卡在结算界面")
			logLine("========== 卡在结算界面：准备重启小程序 ==========")
		case "exception":
			setStatus("脚本异常")
			logLine("========== 脚本异常：准备重启小程序接着打 ==========")
		default:
			setStatus("未完成")
			logLine("========== 未完成 ==========")
		}
	}
	return false
}

// 只停当前这一轮。「停止」按钮走这里：调试器留着不杀，
// 否则再点「开始过关」就得重开小游戏重新注入
func stopFlow() {
	// 打上停止标：先杀正在跑的 node，另外那些不走 flowProc 的阶段
	// （解包、起调试器、重启小程序，几十秒都不受 kill 影响）靠这个标自己退出
	atomic.StoreInt32(&stopRequested, 1)
	if flowProc != nil {
		logLine("正在停止…")
		flowProc.kill()
		flowProc = nil
	}
}

// 用户点了「停止」没有。跑流程的几个长阶段之间都查一下，别让停止点了没反应
var stopRequested int32

func stoppedByUser() bool { return atomic.LoadInt32(&stopRequested) != 0 }

// 关窗口时用：连调试器一起收掉
func shutdownAll() {
	stopFlow()
	dbgMu.Lock()
	if dbgProc != nil {
		dbgProc.kill()
		dbgProc = nil
	}
	dbgMu.Unlock()
}

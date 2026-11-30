#!/bin/bash
# 冷启动一次：起调试器 → 开小程序 → 探上下文。排查「注入到底进没进去」用。
export PATH="/c/Windows/System32:/c/Windows:/usr/bin:/bin:/d/Apply/Git/cmd:$PATH"
NODE="/c/nvm4w/nodejs/node.exe"
DBG="C:/Users/Echo/Desktop/WorkBuddy/sheep-get/pkg/payload/WMPFDebugger"
APP="C:/Users/Echo/Desktop/WorkBuddy/sheep-get/pkg/payload/app"

cd "$DBG" || exit 1
"$NODE" "$DBG/node_modules/tsx/dist/cli.mjs" "$DBG/src/index.ts" --cdp-port 16200 > /tmp/dbg2.log 2>&1 &
DBGPID=$!
echo "调试器 pid=$DBGPID"

for i in $(seq 1 30); do
  if netstat -ano | grep -q ":16200 .*LISTENING"; then echo "端口已监听（${i}00ms）"; break; fi
  sleep 0.5
done

echo "--- 打开小程序 ---"
cmd //c start "" "C:\Users\Echo\Desktop\羊了个羊：星球.lnk"
sleep 18

echo "--- 调试器日志 ---"
tail -6 /tmp/dbg2.log

echo "--- 上下文探测 ---"
cd "$APP" && "$NODE" "C:/Users/Echo/Desktop/WorkBuddy/sheep-get/dev/probe-ctx.mjs"

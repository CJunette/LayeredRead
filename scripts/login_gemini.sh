#!/usr/bin/env bash
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"

if ! command -v agy >/dev/null 2>&1; then
  echo "未找到 Antigravity CLI (agy)，正在安装官方版本..."
  curl -fsSL https://antigravity.google/cli/install.sh | bash
fi

echo ""
echo "=================================================="
echo "  即将启动 Antigravity CLI (agy)"
echo "  如果你已在 Antigravity 客户端登录过 Google/Gemini Pro 账号，"
echo "  它会自动共享系统钥匙串授权，无需重复登录；"
echo "  若尚未登录，按提示在浏览器中完成 Google 登录即可。"
echo "  完成后输入 /exit 退出，回到网页端刷新即可使用！"
echo "=================================================="
echo ""
exec agy

# 第三颗星绘：清理 19 个已废弃旧素材（释放约 733 KB 主包体积）
# 在项目根目录（例如 D:\project）运行：powershell -ExecutionPolicy Bypass -File .\cleanup-legacy-assets.ps1

$files = @(
  "wx-minigame\assets\icon-512.png",
  "wx-minigame\assets\icon-144.png",
  "wx-minigame\assets\ui\logo-home.png",
  "wx-minigame\assets\ui\btn-gold.png",
  "wx-minigame\assets\ui\home\home-bg.jpg",
  "wx-minigame\assets\ui\icon-hourglass.png",
  "wx-minigame\assets\ui\game\game-frame.jpg",
  "wx-minigame\assets\ui\icon-bulb.png",
  "wx-minigame\assets\ui\game\game-die-orb.png",
  "wx-minigame\assets\ui\title-home.png",
  "wx-minigame\assets\ui\btn-paper.png",
  "wx-minigame\assets\ui\card-small.png",
  "wx-minigame\assets\ui\home\home-btn-col.jpg",
  "wx-minigame\assets\ui\home\home-btn-daily.jpg",
  "wx-minigame\assets\ui\home\home-btn-lb.jpg",
  "wx-minigame\assets\ui\home\home-btn-room.jpg",
  "wx-minigame\assets\ui\home\home-btn-streak.jpg",
  "wx-minigame\assets\ui\home\home-icon-moon.png",
  "wx-minigame\assets\ui\home\home-icon-pause.png"
)

$removed = 0
foreach ($f in $files) {
  if (Test-Path $f) {
    Remove-Item -Force $f
    $removed++
    Write-Host "Removed: $f"
  }
}

foreach ($d in @("wx-minigame\assets\ui\home", "wx-minigame\assets\ui\game")) {
  if ((Test-Path $d) -and ((Get-ChildItem $d | Measure-Object).Count -eq 0)) {
    Remove-Item -Force $d
  }
}

Write-Host "Done! Removed $removed legacy asset files."

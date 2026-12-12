# 梦幻坐标工具箱（捉鬼 · 打宝图 纯前端免广告版）

基于浏览器原生 `getDisplayMedia`、`Document Picture-in-Picture` 与本地 **PP-OCRv4（ONNX Runtime Web）** 实现的纯静态网页工具，适配 `800×600` 分辨率，无需后端，可直接部署到 GitHub Pages 使用。

## 功能
- **捉鬼**：支持 11 张小鬼地图 + 9 张大鬼地图、±50 范围框、高概率区域、长寿/傲来/朱紫 77 导标旗、黑白底图、不捉大鬼开关。
- **打宝图**：支持 15 张宝图地图精确打点与场景快捷切换。
- **自动识别**：基于 PP-OCRv4（ONNX Runtime Web）原彩直接识别任务追踪文字，支持跨行地图名自动拼接与拖拽校准识别区域。
- **外置悬浮窗**：支持画中画弹窗把地图放到浏览器外面，随窗口拖拽等比自适应缩放。

## 部署到 GitHub Pages
1. 将仓库所有文件推送/上传至 GitHub 仓库（确保根目录包含 `index.html` 与 `.nojekyll`）。
2. 打开仓库的 **Settings → Pages → Build and deployment**。
3. **Source** 选择 **Deploy from a branch**，分支选择 `main`、目录选择 `/ (root)`，点击 **Save**。
4. 等待 1~2 分钟即可通过 `https://<你的用户名>.github.io/<仓库名>/` 直接访问使用。

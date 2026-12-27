# desktop-notes 桌面钉住记事本

桌面常驻的待办记事本：上半区**长期计划**、下半区**今日待办**，支持截止日期/提醒时间、到点提醒、拖拽排序、手机网页版同步。

---

## 一、安装（只需一次）

前提：电脑装有 [Node.js](https://node.js.org)（18 以上）和 git。

```bash
git clone https://github.com/xiaoxiaomiwang/desktop-notes.git
cd desktop-notes
npm install     # 首次约几分钟，下载 Electron
npm start       # 启动桌面记事本
```

以后想用就进这个目录 `npm start`，或者做个终端别名。

## 二、怎么用

| 操作 | 怎么做 |
|------|--------|
| 新建条目 | 点列表下方"+"（或对应新建按钮），选好分区写内容 |
| 编辑 | **双击**条目，弹出编辑窗 |
| 完成 | 点左侧方框打勾 |
| 调整顺序 | **按住条目直接拖**到想要的位置，松手生效 |
| 移动分区 | 直接拖到另一个分区（上=长期，下=今日），确认后互转 |
| 排序规则 | 默认按"结束时间"升序（提醒时间与截止日期**取较早者**，无时间沉底）；一拖动即自动切为手动排序，设置里可恢复自动 |

提醒：设了提醒时间的条目到点会弹系统通知。

## 三、和其他设备同步（手机 / 其他电脑）

同步走的是家里的"同步服务器"（`server.js`），哪台电脑常开、笔记数据就以哪台为准。

**1. 在数据中心那台电脑上启动服务器**（和桌面应用互不影响）：

```bash
node server.js    # 监听 8787 端口，数据存 server-store.json
```

**2. 手机**：连接同一 WiFi，浏览器打开：

```
http://<数据中心电脑的IP>:8787/?token=<同步token>
```

把这串地址存成书签或添加到主屏幕，以后一点就开。

**3. 其他电脑**：打开记事本的设置面板，"同步地址"填 `http://<数据中心电脑的IP>:8787`，"同步token"填同步 token，保存后自动合并（按条目新旧，后改的胜）。

> 同步 token 是一串 64 位十六进制字符，向服务器主人索取；没有它无法同步。

## 四、拿最新版本

```bash
git pull        # 在项目目录执行，然后 npm start 重启即可
```

手机不用管，刷新页面就是最新版。

## 五、数据存在哪（安全）

- 桌面端本地数据：`~/Library/Application Support/desktop-notes/notes.json`（Mac）
- 服务器数据：项目目录的 `server-store.json`
- **`server-store.json` 和 `node_modules/` 不会上传 GitHub**（见 `.gitignore`）——云端只放程序代码，你的笔记内容只在你自己的设备上

## 六、常见问题

| 现象 | 处理 |
|------|------|
| `npm start` 没反应 | 先确认 `npm install` 跑完了；再确认 node 版本 ≥ 18（`node -v`） |
| 手机打不开页面 | 检查手机和数据中心电脑是否同一 WiFi；检查 `node server.js` 是否在运行 |
| 手机提示 token 无效 | 用带 `?token=` 的完整地址打开，地址别复制漏了 token 部分 |
| 同步不生效 | 设置面板里看"同步状态"；两边都要开着才能实时合并 |
| 端口被占用 | `PORT=8788 node server.js` 换端口，手机访问地址同步改 |

## 七、目录说明（给想改代码的人）

```
main.js / preload.js    Electron 主进程
renderer/               界面（app.js 逻辑、style.css 样式、web.js 手机版存储）
server.js               同步服务器（数据 merge 新者胜）
test-*.js               e2e 测试（隔离环境，不碰真实数据）
docs/design-docs/       设计文档
```

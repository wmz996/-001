# 拾藏历史资料

已将原仓库作为 Git 子模块接入：

- 路径：`history/shicang2.0-project-files`
- 原仓库：https://github.com/wmz996/shicang2.0-project-files
- 固定到的历史仓库提交：`44bbcc40aaa2d348db12e491adfbc66293331d0a`

其中保存拾藏 0.2.0、米仓 4.x 的项目源码、ZIP 备份、README、CHANGELOG、STATUS、架构、数据结构、备份格式、测试说明及 AI 交接资料。

## 当前版本与历史版本

- 当前米仓 1.0.1：本仓库根目录。
- 拾藏 / 米仓 4.x：`history/shicang2.0-project-files` 子模块。
- 山居：仍然独立放在 https://github.com/wmz996/ShanJu 。

不要把历史目录中的旧版程序直接覆盖到根目录。

## 如何查看

GitHub 网页上点击 `history/shicang2.0-project-files` 即可进入原始资料仓库。

完整克隆本仓库并同时取回历史资料时，使用：

```bash
git clone --recurse-submodules https://github.com/wmz996/-001.git
```

原始拾藏资料仓库没有删除、改名或改动；本仓库通过子模块引用它，保留原仓库提交历史。

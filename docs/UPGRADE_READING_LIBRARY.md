# 升级到阅读库版本 / Upgrading to the reading-library version

## 中文

从不带阅读库的旧版升级时，旧文章及其对话、分支、笔记和引用会保留；此前没有阅读库归类的文章会自动进入系统管理的“未归档阅读”。如果你已使用过阅读库测试版，已加入普通阅读库的文章保留原归类，不会被移出或重复放入未归档库。

1. 停止 LayeredRead。在项目之外备份**整个 `data/` 文件夹**，以及任何保存在其中之外的原始阅读文件。`data/` 可能包含 Google Drive 授权信息，勿公开分享备份。
2. 获取新版本并按 [README](../README.md) 安装依赖、重新构建前端。升级时保留旧的 `data/reading.db`、`data/pdfs/` 和 `data/webpages/`，不要用空数据库替换它们。
3. 运行 `bash scripts/start.sh`，等待启动完成。首次启动会给现有文章创建独立档案，在 `data/library/pre-migration-reading.db` 保存迁移前数据库备份，并创建或复用“未归档阅读”系统库。原 PDF 和网页缓存不会自动删除。
4. 打开阅读库，检查“未归档阅读”、文章数量以及几篇文章的原文、对话和笔记。原本归类在普通库中的文章仍在那些库里。未归档阅读可以拖动或添加到新库；它加入第一个普通库后自动离开未归档库。
5. 检查服务日志是否有归档失败，并在项目目录运行 `sqlite3 data/reading.db 'select count(*) from archive_dirty;'`。正常完成时结果应为 `0`；非零表示有待重试的归档，先保留旧数据并查看日志。归档失败不会撤销已提交的数据库变更。

如果升级后阅读不完整，停止服务，保留当前 `data/`、升级前备份和日志，不要反复删除数据库或迁移标记。参考[存储与恢复指南](LIBRARY_STORAGE_AND_MIGRATION.md)在新的空目录演练恢复。`pre-migration-reading.db` 是一次性数据库备份，不包含所有 PDF 或网页文件，也不是持续备份。

从本机既有文件夹导入新阅读时，在 `data/library/` 下关联或创建库，将文件复制到该库第一层并手动同步。已经在 LayeredRead 中的文章请用“归类已有阅读”，避免把同一原文再次导入成新条目。同步不扫描子文件夹；编辑生成的 Markdown 不会回写应用。对话和其他完整工作数据仍保存在 `reading.db` 中，不能只备份某个库文件夹。

## English

When upgrading from a version without libraries, existing articles, conversations, branches, notes and citations are preserved. Readings that do not already belong to a normal library are automatically placed in the system-managed **Unfiled** library. If you used a previous library preview, existing normal-library memberships remain intact; those readings are not moved into Unfiled.

1. Stop LayeredRead. Back up the **entire `data/` directory** outside the project, plus any original reading files stored elsewhere. The directory may contain Google Drive credentials; do not publish your backup.
2. Obtain the new version and install dependencies and rebuild the frontend as described in the [README](../README.md). Retain the existing `data/reading.db`, `data/pdfs/` and `data/webpages/`; do not replace them with an empty database.
3. Run `bash scripts/start.sh` and wait for startup. The first run creates per-reading archives, saves a pre-migration database backup at `data/library/pre-migration-reading.db`, and creates or reuses the system Unfiled library. Existing PDF and webpage caches are retained.
4. Open the library workspace and check Unfiled, the number of readings, and the source, conversations and notes of several readings. Readings already assigned to normal libraries remain there. Drag or add an unfiled reading to a library; it automatically leaves Unfiled after its first normal assignment.
5. Check the service log for archive errors and run `sqlite3 data/reading.db 'select count(*) from archive_dirty;'` from the project directory. The result should be `0`; a nonzero result indicates pending archive writes. Retain the old data and inspect the logs. Failed archive writes do not roll back an already committed database change.

If anything is missing, stop the service and preserve the current `data/`, your pre-upgrade backup and logs; do not repeatedly delete the database or migration marker. Follow the [storage and recovery guide](LIBRARY_STORAGE_AND_MIGRATION.md) to rehearse recovery into a new empty directory. `pre-migration-reading.db` is a one-time database backup: it does not include all PDFs or webpage files and is not a continuing backup.

To import files from an existing local folder, create or link a library under `data/library/`, copy supported files into its top level and sync manually. For readings already in LayeredRead, use **Organize** instead of importing their originals again. Sync does not traverse subfolders, and edits to generated Markdown are not imported. Full working data remains in `reading.db`, so a single library folder is not a complete backup.

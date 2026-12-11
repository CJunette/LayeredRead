# LayeredRead agent guidance

When a user asks you to create or manage a reading library, follow [the storage and migration guide](docs/LIBRARY_STORAGE_AND_MIGRATION.md), especially its notes on preserving document IDs, source files, dirty archive records, and backups. Do not create a library or classify readings without a user request.

The local service can create or reuse `data/library/默认阅读库` with `POST /api/libraries/default`; this operation is idempotent and does not add or move documents. Use `GET /api/libraries/unfiled` to inspect unassigned readings, and `POST /api/libraries/{id}/documents/batch` with `{"document_ids":[...]}` to add explicitly selected readings and their existing conversations/notes. Use the normal sync and overview endpoints documented below for user-requested management. Avoid direct edits to generated archive files or direct SQL writes; these can bypass synchronization. Verify API results and do not import an existing document a second time merely to classify it.

`未归档阅读` is a system-managed library, distinct from the optional `默认阅读库`. Preserve the membership invariants and upgrade/recovery behavior in the guide's “核心不变量：系统未归档阅读库” section whenever refactoring document creation, deletion, import, assignment, sync, or recovery. Do not directly assign or remove members of this system library; add a reading to a normal library and the system membership adjusts automatically.

## 中文说明

用户要求创建或管理阅读库时，请遵循[存储与迁移指南](docs/LIBRARY_STORAGE_AND_MIGRATION.md)，保护文章 ID、原文件、待归档队列和备份；不要未经用户要求自行创建库或归类。可使用 `POST /api/libraries/default` 创建或复用可选的普通默认库，使用 `GET /api/libraries/unfiled` 查看未归档阅读，再通过 `POST /api/libraries/{id}/documents/batch` 将用户选择的文章加入普通库。避免直接修改生成的归档文件或数据库，避免为归类而重复导入已有文章，并验证操作结果。

系统“未归档阅读”库与可选的普通“默认阅读库”不同。重构文章创建、导入、删除、归类、同步或恢复流程时，必须保持指南中“核心不变量：系统未归档阅读库”一节的规则。不要直接增删系统库成员；将阅读加入普通库后，系统归类会自动调整。

Shared citation discussions are a single canonical node/message tree projected into both papers. Preserve the other paper's shared portion if either paper is deleted; private conversations remain only in the deleted paper's existing tombstoned recovery archive. Do not duplicate generation or silently drop the relationship when rebuilding archives. See the guide's “共享引用追问 / Shared citation discussions” section before changing these paths.

引用追问是由两篇论文共同引用的一棵真实节点和消息树。删除任一论文时，保留另一篇论文可见的共享部分；已删除论文独有的对话只留在现有的隐藏恢复归档中。不得重复生成消息或在恢复归档时静默丢失关联。修改相关流程前，请参阅指南中的“共享引用追问 / Shared citation discussions”。

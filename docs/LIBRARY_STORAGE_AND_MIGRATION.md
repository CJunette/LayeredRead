# 阅读库的存储、兼容性与迁移

本文描述当前实现，供用户和后续维护 LayeredRead 的 agent 使用。阅读库默认根目录是项目内的 `data/library/`；`data/reading.db` 仍是包含全文、对话和笔记的运行时数据库，并非只含路径的轻量索引。

## 目录结构

```text
data/
  reading.db                         # 当前运行时数据库
  pdfs/                              # 当前 PDF 服务依赖的副本
  webpages/                          # 当前网页服务依赖的缓存
  img_cache/                         # 图片缓存
  library/
    catalog.json                     # 设置与阅读库定义的结构化快照
    pre-migration-reading.db         # 第一次迁移前的一次性数据库备份
    articles/                        # 系统管理的文章池（所有库共享）
      文章标题--文章ID/
        record.json                  # 包括原文、节点、消息、笔记、引用、归类关系
        article.txt                  # 提取正文
        reading.md                   # 自动生成的可读阅读记录
        notes.md                     # 自动生成的可读笔记
        profile.md                   # 自动生成的文章信息
        source.pdf / source.html     # 可能存在的原文或网页副本
    机器学习/                        # 用户创建或关联的真实阅读库目录
      论文A.pdf                      # 可由用户放入的文件
      .layeredread-library.json      # 系统生成的归类快照，Finder 默认隐藏
      .layeredread-overview.md       # 用户保存的统筹文档，Finder 默认隐藏
```

- 文章资料保存在共享的 `articles/` 中，库内文章通过数据库里的成员关系引用。将已有阅读加入一个库不会移动原文，也不会在该库文件夹里创建文章目录；一篇阅读可属于多个库。
- `record.json` 是结构化恢复材料；`reading.md`、`notes.md`、`profile.md` 和 `article.txt` 是应用生成的查看文件。对生成文件的外部编辑不会导入数据库，后续保存可能覆盖这些编辑。仅有 Markdown 不足以保证完整、无损还原所有 ID 和引用。
- `source.pdf`、`source.html` 只在对应旧副本或缓存可用时生成。它们并不保证涵盖每一种导入文件的原始字节；请保留自己的原文件。现有实现仍使用 `data/pdfs/` 和 `data/webpages/` 提供服务，迁移后不能仅凭存在 articles 副本就删除这些目录。
- `catalog.json` 记录设置、各库 ID、名称、路径及旧版库级联合阅读字段；文章成员关系在各文章的 `record.json` 中。运行时仍从数据库读取，重建索引时依赖 `catalog.json`。修改或删除它不会立即整理你的文件，也不能用于管理文件夹；删除会损害恢复能力。它是自动生成的快照，后续数据库修改可能重写它。
- `pre-migration-reading.db` 是首次迁移前的数据库备份，只生成一次，不随新阅读更新；它不是当前数据库，不参与日常扫描，也不是持续备份。保留或另行备份它即可。它不包含单独的 PDF 或网页文件。
- `.layeredread-library.json` 由应用生成并可能被覆盖；`.layeredread-overview.md` 是可通过界面编辑的统筹文档。不要把 `articles/` 注册为阅读库，也不要把自动生成的 `reading.md` 当成普通新文章重新同步。
- 从应用删除文章后，归档目录保留并写入 `.deleted` 标记；重建脚本跳过有该标记的记录。不要把保留目录误认为仍在应用内。

## 新建阅读库与放入已有文件

1. 打开“阅读库”→“新建 / 关联阅读库”，在 `data/library/` 中创建一个新文件夹；或者先在 Finder 中在 `data/library/` 下创建文件夹，再在界面关联该文件夹。必须在界面完成创建或关联，单纯创建目录不会注册阅读库。
2. 将已有 PDF、Markdown、TXT、HTML 文件**复制**到该库目录的第一层。保留旧目录，确认导入正常后再自行决定是否清理。当前同步不递归扫描子目录，也不扫描符号链接。一个含多级子文件夹的旧目录需要把文件整理到各自阅读库的第一层，或逐个子目录分别注册为库。
3. 选择阅读库并点击“同步文件夹”，检查库内文章及错误提示。同步会导入文章，并在共享 `articles/` 中生成独立记录。只有修改/增删文件后再次点击同步，应用才会重新检查。
4. 已经在 LayeredRead 里的文章与对话，优先使用“归类已有阅读”加入目标库，而非再次复制其 PDF 后同步。后者会作为新文章导入，可能产生重复条目；系统不会自动按内容把它与已有对话合并。
5. 普通的 `.md` 文件在目录同步时按文章正文导入；不能依此自动恢复 LayeredRead 的阅读树或关联笔记。若手头是 LayeredRead 导出的阅读记录和笔记 Markdown，请使用已有的 Markdown 导入功能，并核对结果，再在“归类已有阅读”中加入目标库。

同步时，已经登记但在源目录中丢失的文件会报告缺失并保留阅读记录；同一目录内具有相同内容且能唯一匹配的重命名会保留文章 ID。文件从库中移出但仍在文件夹中时，下次同步可能重新导入。已关联库的路径存储为绝对路径，因此直接移动或改名已经注册的库目录会导致路径失效；当前没有自动更新路径的迁移功能。涉及已注册的库时，先备份数据库和整个 data，保留原目录，并通过应用重新关联新的目录；不要假设已有成员关系会自动转移或自动去重。

## 给 agent：从旧版数据库迁移

先停止旧服务，并备份整个旧 `data/`（尤其是 `reading.db`、`pdfs/`、`webpages/` 和原始阅读文件）。不要清空数据库、不要移动 PDF/网页缓存、不要为了重新触发迁移而直接删除迁移标记。

将旧 `data/` 放入新版本项目对应位置后，正常启动新服务。启动顺序是 `db.init_db()`、`libraries.init()`、`storage.migrate()`；后者首次创建 `archive_dirty` 和触发器，使用 SQLite backup API 在 `data/library/pre-migration-reading.db` 创建一次性备份，将现有文章和 catalog 标记待归档，再执行归档。`settings` 表的 `archive_migration_v1` 标识首次迁移已经启动；再次启动不应重复创建备份，而会重试未完成的 `archive_dirty` 条目。若旧数据本身含有现有阅读库记录，其绝对路径会被保留，不会自动搬迁到新根目录。

迁移后核对：

- 比较 `documents` 的 ID 集合与 `data/library/articles/*/record.json` 中的文档 ID；检查 `archive_dirty` 是否为空，并查看服务日志中的归档失败。不要仅凭计数确认无损。
- 对选取的文章核对原文、节点、消息、笔记、引用、库归类及 PDF/网页是否可打开。旧版未曾保存的原始文件或网页不可凭空恢复。
- 在临时目录运行重建脚本，比较新旧数据库 `documents`、`nodes`、`messages`、`notes`、`note_citations`、`library_documents` 的记录；迁移验证不要覆盖生产数据库。
- 新增或修改数据后，使用 `database.get_conn()` 等既有写入路径，使 dirty 触发器和提交后的 `storage.flush()` 生效。任何绕过该流程的数据库直写都需显式处理归档；涉及 schema 的变更必须同时更新 `storage._record()`、`rebuild_index()`、格式版本和兼容性测试。重建脚本目前支持 format 1 和 2，不应假设它兼容未来 schema。
- 归档在数据库提交后执行；写入失败会记录日志并保留 dirty 条目供下次启动或后续写入重试，数据库提交不会被撤销。多文件更新不是整体原子事务。不要把成功响应当作外部磁盘快照已必然成功。

## 重建与备份

先停止服务并备份当前 `data/` 和所有阅读库原始文件。使用新的空目标目录运行：

```bash
cd backend
uv run python rebuild_library_index.py ../data/library /绝对路径/新的恢复目录
```

脚本使用 `catalog.json` 和非删除状态的 `articles/*/record.json` 重建新目录的 `reading.db`，并复制可用的 `source.pdf` 和 `source.html` 到新目录的 `pdfs/` 与 `webpages/`。它拒绝覆盖已有 `reading.db`。脚本不会把 `library/`、图片缓存、认证配置或未能归档的原始文件复制到恢复目录；也不会调整 catalog 中的绝对库路径。先核对记录和源文件，再另行复制所需目录，并人工处理变更的路径；不要直接替换正在运行的生产数据库。

常规备份应覆盖整个 `data/`，以及任何不在其中的原文件；应确保数据库和文章归档同步完成。`data/` 还可能包含 Google Drive 授权文件，分享备份前应妥善处理凭据。

## Agent 操作本地阅读库

在用户要求创建默认库或管理阅读数据时，agent 可通过运行中的本地服务执行以下操作；不要因看到未归档阅读而自动替用户归类：

```bash
# 创建或复用 data/library/默认阅读库；不会自动移动或归类文章
curl -X POST http://127.0.0.1:8000/api/libraries/default
# 查看已有阅读库与未加入任何库的阅读
curl http://127.0.0.1:8000/api/libraries
curl http://127.0.0.1:8000/api/libraries/unfiled
# 对用户明确选择的文章建立归类关系（使用实际 ID）
curl -X POST http://127.0.0.1:8000/api/libraries/LIBRARY_ID/documents/batch \
  -H 'Content-Type: application/json' -d '{"document_ids":["DOCUMENT_ID"]}'
```

`POST /api/libraries/{id}/sync` 同步库目录第一层的源文件；`PATCH /api/libraries/{id}` 可保存 `overview`；联合阅读应通过 `PATCH /api/documents/{id}/reading-context` 按文章设置。仅在用户要求时调用这些写操作。需要创建其他名称的库时，先用 `GET /api/libraries/browse` 查看根目录，再通过 `POST /api/libraries` 传入根目录内的绝对路径和 `create_directory: true`。绝不要直接改写 `catalog.json` 或 `record.json` 来管理归类；应使用 API，以维护数据库和归档同步。导入会创建文档，已有文档应直接归类以免重复。操作后检查返回数据和服务日志，保留原始文件。

## 核心不变量：系统未归档阅读库

`未归档阅读` 是系统自动创建、持久化的特殊阅读库，不等同于用户可另外创建的 `默认阅读库`。其库 ID 保存在 `settings.system_unfiled_library_id`，库记录与归类关系仍使用 `libraries` 和 `library_documents`；默认对应 `data/library/未归档阅读/`。如果此路径已被其他已注册库或不安全的文件占用，系统会尝试 `未归档阅读 (系统)`，不会接管原有阅读库。

必须保持以下行为：

1. 新创建的每篇文章在没有其他阅读库时自动属于系统未归档库；升级时将现有未归类文章纳入，并保留原文章 ID、对话及笔记。
2. 加入任意普通阅读库时自动移出系统未归档库；一篇文章可以同时属于多个普通库。移出某个普通库时，如果仍属于其他普通库，就继续保留那些归类；移出最后一个普通库时，自动回到系统未归档库。
3. 删除文章应删除其索引和归类，不得因归类触发器重新生成文章；已有归档删除策略仍适用。
4. 未归档库由系统维护，用户和 agent 应通过把文章加入普通库来归类，而不是直接添加或移除系统库成员。`GET /api/libraries/unfiled` 返回没有普通库归类的文章；库列表及详情中的 `system_unfiled` 标识系统库。此库不参与联合阅读，也不作为可手动同步的目录。系统目录不是文章源文件存放位置，切勿把文件放进去期待自动导入。
5. 重启、升级和从结构化归档重建索引后，必须保留同一个系统库 ID，并校正旧的未归类或冲突状态。文章档案 `record.json` 中的 `memberships` 和 `catalog.json` 中的系统库设置必须与数据库一致；不得丢失旧库 ID 或现有归类。

当前实现位于 `libraries.ensure_unfiled_library()` 中的 SQLite 触发器和启动时校正步骤。重构时可以更换机制，但必须覆盖所有写入路径（普通 API、批量归类、目录同步、文章导入、删除、恢复和 agent 操作），确保以上不变量在提交后成立，而不是只在前端或单个接口内处理。必须使用隔离数据库测试：新建文章、多个普通库、移出非最后一个库、移出最后一个库、删除文章、重启和档案恢复，并核对未归档列表和持久化成员关系。

---

# Reading-library storage, compatibility and migration (English)

This section describes the current implementation for users and future agents. The default library root is `data/library/`. `data/reading.db` is a complete live working database containing extracted text, conversations and notes, not merely a small path index.

## Layout and ownership

- `data/library/articles/<title>--<document-id>/` is the shared system-managed article pool. `record.json` contains structured article data, nodes, messages, notes, citations and library memberships. `reading.md`, `notes.md`, `profile.md` and `article.txt` are generated views. `source.pdf` and `source.html` are present only if a corresponding source copy is available.
- A normal library is an actual folder under `data/library/`. Its `.layeredread-library.json` is a generated membership snapshot; `.layeredread-overview.md` is the user-editable overview. Folder names beginning with `.` may be hidden by Finder. Articles belong to libraries through database membership; organizing an existing reading does not physically place its article archive in each library. A reading may belong to multiple normal libraries.
- `catalog.json` is a generated snapshot of settings and library IDs, names, absolute paths and the legacy library-level joint-reading field. Article memberships live in each `record.json`. The live app uses SQLite; index recovery needs the catalog. Do not manually edit or delete the catalog to organize files.
- `pre-migration-reading.db` is a one-time SQLite backup made before the first archive migration. It is not refreshed, does not include separate PDF/webpage files, and is not a replacement for ongoing backups. It is not scanned as a reading.
- `data/pdfs/` and `data/webpages/` remain in use by the application. Do not remove them merely because article archives contain copies. Original file bytes are not guaranteed to exist for every import; retain original files separately. A deleted reading's archive remains with a `.deleted` marker and is skipped by index recovery.
- External edits to generated Markdown and structured records are not imported; subsequent app updates may overwrite them. Do not register `articles/` as a library or re-import generated `reading.md` files as ordinary articles.

## Create a library or import an existing folder

Create or link a directory under `data/library/` through the library interface; creating a folder in Finder alone does not register it. Copy PDF, Markdown, TXT or HTML sources into the library's top level and click **Sync folder**; retain the original folder until you verify the results. Sync is manual, ignores subdirectories and symlinks, and must be repeated after changes. Register nested folders as separate libraries or organize sources into the top level. A missing source is reported but its reading history is kept. A uniquely identified same-content rename within the folder keeps the document ID; a removed file that remains on disk can be reimported on a later sync.

For a reading already in LayeredRead, use **Organize** to assign it. Copying its PDF and syncing creates another reading rather than automatically merging existing conversations. Synced Markdown is treated as article content; use the existing Markdown import workflow for LayeredRead exports and verify the restored tree and notes. Registered paths are absolute. Moving or renaming an existing registered library does not update its path or migrate its memberships automatically: back up `data/`, retain the original folder, and handle the new registration and any duplicates deliberately.

## Legacy upgrade and validation for agents

Stop the old server and back up the entire old `data/`, including `reading.db`, `pdfs/`, `webpages/`, and originals stored elsewhere. Retain these at their expected paths in the new installation. On startup the app runs `db.init_db()`, `libraries.init()`, `storage.migrate()` and `ensure_unfiled_library()`. The first archive migration creates triggers and an `archive_dirty` queue, writes a consistent SQLite backup to `data/library/pre-migration-reading.db`, queues all documents and the catalog, and stores the `archive_migration_v1` setting. Later starts retry pending archive records. Existing library paths are not automatically relocated. Do not delete the migration marker to force a rerun.

After migration compare document ID sets against `articles/*/record.json`, inspect `archive_dirty` and logs, and check original content, nodes, messages, notes, citations, memberships and source availability. Validate recovery in an isolated destination and compare table contents, not just counts. Material that the old version never stored cannot be recovered.

Archive writes happen after the SQLite commit. Failures are logged and remain in `archive_dirty` for retry; the database commit is not rolled back, and the collection of files is not updated as a single atomic transaction. Use the established `database.get_conn()` write paths and maintain archive synchronization. Schema changes must update the structured snapshot, recovery logic, format version and compatibility tests. The recovery code currently handles formats 1 and 2, not arbitrary future versions.

## Recovery and backup

Stop the app and back up the current `data/` and all external originals. Rebuild into a **new** destination that does not contain a database:

```bash
cd backend
uv run python rebuild_library_index.py ../data/library /absolute/path/to/new-recovery-directory
```

The command uses `catalog.json` and non-deleted `articles/*/record.json` files to reconstruct `reading.db`, and copies available PDF and HTML source copies to the destination's `pdfs/` and `webpages/`. It refuses to overwrite an existing `reading.db`. It does not copy `library/`, image caches, credentials or unavailable originals, and does not rewrite absolute library paths. Verify the result and separately copy necessary files and handle moved paths before using it. Never replace a live database. Regular backups should include all of `data/` and external source files after checking pending archive writes; protect any credentials in the backup.

## Agent operations

Only perform write operations at the user's request. `POST /api/libraries/default` creates or reuses an optional normal `默认阅读库` without assigning readings; `GET /api/libraries` and `GET /api/libraries/unfiled` inspect libraries and unfiled readings. `POST /api/libraries/{id}/documents/batch` with `{"document_ids":["..."]}` assigns selected existing readings without reimporting them. `POST /api/libraries/{id}/sync` synchronizes top-level files, and `PATCH /api/libraries/{id}` updates `overview`; use `PATCH /api/documents/{id}/reading-context` for the per-paper joint-reading setting. To create another library, browse with `GET /api/libraries/browse` and submit an absolute path under the root to `POST /api/libraries` with `create_directory: true`. Use the API, inspect results and logs, and retain originals rather than editing generated snapshots or SQL directly.

## Core invariant: system Unfiled library

The system-managed `未归档阅读` library is distinct from the optional normal `默认阅读库`. Its stable ID is stored in `settings.system_unfiled_library_id` and its membership is in `library_documents`. It normally has a directory `data/library/未归档阅读/`; if that path is occupied by an already registered library or an unsafe file, startup tries `未归档阅读 (系统)` without taking over the existing library.

Every new or legacy reading without a normal library belongs to Unfiled. Adding any normal library automatically removes its Unfiled membership. Multiple normal memberships are allowed. Removing a non-final normal membership preserves the remaining ones; removing the final normal membership returns the reading to Unfiled. Deleting a document must not recreate it. Unfiled is maintained by the system: do not directly add/remove members, enable joint reading, or sync this directory as a source. Its folder is not the source-file store. `GET /api/libraries/unfiled` reports documents without normal membership; `system_unfiled` marks the special library in list/detail responses.

Restart, upgrade and index recovery must preserve the system ID and reconcile missing or conflicting memberships without losing prior normal-library memberships. Snapshot memberships and catalog settings must match the database. SQLite triggers and startup reconciliation in `libraries.ensure_unfiled_library()` implement this today. A refactor may change the mechanism, but must enforce the invariant across every document creation, import, deletion, assignment, folder sync, recovery and agent path, not only in the UI. Test new readings, multiple normal memberships, removal of non-final and final memberships, deletion, restart, recovery, the Unfiled list and archived membership using isolated databases.


## 按文章设置的联合阅读 / Per-paper joint reading

联合阅读由 `documents.joint_reading` 控制，每次提问读取当前值；开启时检索该文章所属的所有普通阅读库（不含系统未归档库）。初次导入可同时指定一个普通库和开关，再发起首次自动对话。升级旧数据库时，属于至少一个旧版已开启联合阅读库的文章会一次性继承开启状态；此后按文章独立控制，旧版库级 `joint` 字段保留用于兼容但不再控制上下文。文章归档记录和索引恢复必须保留该字段；旧格式归档缺少此字段时根据旧库设置推断。

Joint reading is controlled by `documents.joint_reading` and evaluated for each question. When enabled, it retrieves from all normal libraries containing that paper, excluding the system Unfiled library. Import can assign a normal library and set the switch before the first automatic question. A one-time upgrade carries forward the enabled state for papers in any previously enabled library; subsequent changes are per paper. The legacy library `joint` field remains for compatibility but no longer controls context. Article archives and index recovery must preserve the field; legacy records without it infer the value from the old library settings.

## 共享引用追问 / Shared citation discussions

在追问框中可为用户提供的每篇 PDF 或网页选择目标阅读库。新阅读默认进入系统“未归档阅读”；选择普通库时，导入后通过普通归类接口加入该库，系统自动移除未归档归类。当前界面不自动核对论文身份。搜索参考文献会将查询文本发送到 Crossref。确认后的追问存储在一组真实节点和消息中，`shared_citation_threads` 将另一篇论文关联到同一追问树；另一篇论文的节点是读取时投影，不能复制生成消息或直接写投影。普通后续分支也属于共享追问树。对话上下文包含主论文和引用论文的有限正文摘录。

删除原论文时，事务内先把共享追问树重新归属至存活的引用论文，再删除原论文；删除引用论文时，原论文保留共享追问树。未共享的独立对话随被删论文从数据库删除。当前为防止误删共享树，包含共享对话的分支及共享树内部的分支不能单独删除；共享追问树可以继续创建新的引用关联。候选导入后即使不建立关联，条目仍保留在未归档库，可由用户自行处理。

文章结构化归档格式 2 新增 `shared_links`，两篇关联文章的记录都保存关系，重建索引时在全部文章和节点恢复后去重重建；格式 1 继续受支持。节点和消息发生变化时需将共享对方标记为待归档。重构时必须验证：唯一消息存储、两边继续追问、任一文章删除时只保留交集、未归档不变量、缺失关联文件时的安全失败和归档恢复。格式 1 的阅读器不能保证恢复格式 2 的共享关系。

In a follow-up, each user-provided PDF or webpage can be assigned to a selected library. New readings default to the system Unfiled library; choosing a normal library assigns the imported document through the normal API, automatically removing Unfiled membership. The current interface does not automatically verify paper identity. Reference searches send the query to Crossref. The discussion is stored as one tree of real nodes and messages; `shared_citation_threads` associates the other paper with a read-time projection of that tree. Do not duplicate generated messages or write to a projection. Ordinary descendants are shared as part of the tree. The prompt includes bounded excerpts from the main and cited papers.

Deleting the original paper moves the shared tree to the surviving cited paper in the same database transaction; deleting the cited paper leaves the shared tree with the original. Private conversations of the deleted paper are removed from the database. To protect the shared tree, a branch containing or belonging to a shared conversation cannot currently be deleted individually, but nested citation sharing inside an existing shared tree is supported. A prepared candidate remains Unfiled even if the user does not create the link.

Article archive format 2 adds `shared_links` to both participating records. Recovery accepts formats 1 and 2 and reconstructs deduplicated links only after all documents and nodes exist. Changes to shared nodes or messages must mark the other paper dirty. Refactors must test single-copy messages, follow-ups on both sides, deletion preserving only the intersection, the Unfiled invariant, safe failure on missing relationships, and archive recovery. Older format 1 readers cannot be assumed to restore format 2 relationships.


### 多篇与多层引用 / Multiple and nested citations

同一次选文可分别导入多个 URL 或 PDF；每篇建立独立引用条目和共享分支，独立生成一次回答，避免把多篇文献混成一份回复。共享分支可继续创建引用分支；嵌套追问上下文包含其祖先链上相关的引用论文，按统一预算截取。删除原始所有者时，先迁移最外层共享子树，再保留子树内对其他存活论文的关联；不要逐个迁移嵌套节点导致共享关系断裂。

A single selection can import multiple URLs or PDFs. Each becomes its own cited-paper entry and shared branch, generating a separate answer. Shared branches may cite further papers. A nested follow-up receives bounded context from cited papers on its ancestor path. When deleting the original owner, transfer each outermost shared subtree first and preserve links to other surviving papers; moving nested nodes separately would break their relationships.
# 共享笔记兼容性 / Shared note compatibility

共享对话中的选中文字创建一份共享笔记，在可见该对话的文章中显示；私有内容的笔记仍只属于当前文章。追加引用要求选中文字和笔记具有相同的可见范围，否则需要新建笔记。删除文章时共享笔记随共享对话保留，私有笔记遵循原删除策略；旧笔记不会自动变成共享笔记。

数据库升级为 `notes` 添加可空的 `shared_node_id`，旧笔记 ID 和内容保持不变。包含共享笔记的归档采用格式 3；当前恢复工具支持格式 1、2 和 3。旧恢复工具不能安全恢复格式 3，应先升级。共享笔记更新会触发归档同步，勿直接修改生成的归档。

Notes created from shared conversations have one canonical record, visible in associated papers; private notes remain local. Appended citations must have the same visibility as their note; otherwise create another note. Shared notes survive deletion alongside their conversation, while private notes follow the existing deletion policy. Existing notes are not retroactively shared.

The upgrade adds nullable `notes.shared_node_id` while preserving existing note IDs and content. Archives containing shared notes use format 3; the current recovery tool accepts formats 1, 2 and 3. Older recovery tools cannot safely restore format 3 and must be upgraded. Shared-note changes trigger archive synchronization; do not edit generated archives directly.

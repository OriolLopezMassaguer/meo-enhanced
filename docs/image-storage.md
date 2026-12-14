# 图片与附件 / Images & attachments

打开编辑器的 **设置 → 图片与附件 → 附件保存位置**。粘贴、普通拖入、替换图片和整理文档附件共用这里的目录。以 draft.md 为例：

- **按文档名分开（新用户默认）**：在文档旁自动追加不含扩展名的文档名，例如 `./assets/draft/`。
- **同目录文档共用**：使用 `./assets/`，也可以输入 images/screenshots 等文件夹名称。
- **自定义路径（高级）**：输入绝对目录、相对当前文档的目录或变量规则；“选择文件夹”打开系统目录选择器，点击变量按钮可插入变量。

选中某一项后，路径控件就在该选项下面展开。前两项的固定前缀 ./ 表示当前 Markdown 文档所在目录，不可编辑。无需工作区。有效修改自动保存；既有图片不会移动。未保存文档需要先保存为本地 Markdown 文件，再粘贴图片。

| 变量 | 对 /notes/draft.md 的值 |
| --- | --- |
| ${fileDirname} | /notes |
| ${fileBasename} | draft.md |
| ${fileBasenameNoExtension} | draft |
| ${fileExtname} | .md |

例如 ${fileDirname}/images/${fileBasenameNoExtension} 对应 /notes/images/draft。高级相对路径（如 ../images）以文档目录为起点。插入的 Markdown 优先使用相对路径；Windows 跨盘目录使用绝对路径。保存不覆盖同名文件，不允许通过符号链接或目录联接重定向。

## 图片命名

新用户默认使用自动命名。保存示例显示完整路径。

| 预设 | 示例 |
| --- | --- |
| 自动（默认） | 按文档分开时使用 `assets/设计方案/image-1.png`，共用及自定义路径使用 `设计方案-1.png` |
| 日期时间 | `2026-10-20-143025.png`（本地时间） |
| 图片序号 | `image-1.png`、`image-2.png` |
| 文档名＋序号 | `设计方案.md` 中生成 `设计方案-1.png`、`设计方案-2.png` |
| 毫秒时间戳 | `1792477825000.png` |

旧配置省略命名规则时继续使用文档名＋序号。序号从目标目录内同前缀图片的最大编号继续，不区分图片格式；并发重名自动递增且不覆盖。删除图片不整理编号。日期时间和时间戳重名时追加数字后缀。

命名规则用于粘贴、拖入复制和替换时新建的图片。相同内容的图片仍可复用目标目录中的现有文件。整理时优先保留原文件名。文档改名后，新图片采用新文档名，旧图片和链接保持原样。扩展名由实际图片类型决定，设置预览中的 `.png` 仅为示例。中文路径保持可读；空格、括号、百分号等字符在插入的 Markdown 目标中正确转义。文档名中的跨平台非法文件名字符替换为 `-`。

## VS Code 配置

已有图片的读取不受粘贴保存目录设置影响。普通 Markdown 和 HTML 图片先按文档目录查找；未命中的裸相对路径再尝试最近的 `.obsidian` 仓库根目录，或当前文档所属工作区。识别到仓库后不再尝试外层工作区。显式 `./`、`../` 及绝对路径保持原意；同名图片优先使用文档目录中的文件。预览、外部打开和 HTML/PDF/Word 导出使用相同规则，不改写文档中的链接。

新设置保存模式以及两种输入的值：

    "meoEnhanced.imageStorage": {
      "mode": "perDocument",
      "folder": "assets",
      "rule": "${fileDirname}/assets",
      "naming": "auto"
    }

mode 可为 default、perDocument、advanced。前两种使用 folder，高级使用 rule。imageStorage 未设置或为 null 时，保留旧 imageFolder 的原有位置，包括其工作区相对规则。设置窗口只展示旧规则实际位置，主动修改后才启用新规则。首次使用扩展时默认按文档名分开。升级时保留已有选择，之前使用默认值的用户仍使用文档旁的 assets 和文档名＋序号。扩展历史状态被清空且没有显式配置时，按新用户处理。

`naming` 可为 `auto`、`dateTime`、`imageSequence`、`documentSequence`、`timestamp`，省略时为 `documentSequence`。调整命名时沿用当前显示的保存目录。

通常写入 VS Code 用户设置；已有显式文件夹/工作区覆盖时自动保持其作用域。无效规则不替换上次有效设置。选择目录后，直到下一次粘贴才会写入图片。

## 拖入图片

把本地图片拖到实时或源码正文会复制到上述保存位置，沿用粘贴图片的命名规则。在拖拽来源提供本地文件地址时，按住 Shift 拖入只插入原图的 `file:` 引用。若系统没有提供地址，编辑器会提示松开 Shift 重新拖入。两种方式都保留原文件。绝对路径可能包含本机目录信息，分享前请检查。

## 整理文档附件

在实时或源码模式打开已保存到本地的 Markdown，从 **设置 → 图片与附件** 点击 **整理当前文档附件…**，或按 **Alt+/**，选择 **整理文档附件**。扫描使用编辑器里的当前内容，包括尚未保存的修改。

1. 核对目标目录、各类附件的数量和总大小。默认使用当前生效的附件保存位置，已在目标目录内的文件不再复制。若配置在其他盘，需临时选择与文档同盘的目录以生成相对链接。可直接输入相对于文档的路径或同盘的绝对路径，也可以点击 **浏览…** 选择文件夹。确认整理后才会创建缺少的目录。
2. 在 **工作区外附件** 中核对实际路径，只勾选愿意复制的文件。默认全部不选。没有打开工作区时，以文档所在目录为界。展开 **未找到或超出限制** 可查看保留原链接的文件。
3. 点击 **整理附件**。同名同内容的副本会复用，同名不同内容的文件会自动加序号。整理成功的引用会改为相对路径，原件保留。整理完成后，正文下方会短暂显示更新的引用数量。复制失败时弹窗会保留详情。

支持 Markdown 链接和引用定义、HTML 及 Wiki 引用中的本地图片、音视频、PDF、Office 文件等。网络链接、其他 Markdown 文档、代码示例和无法复制的附件保留原样。整理不会改变以后粘贴图片的保存设置。

单次支持最多 200 万字符的文档，检查最多 512 个不同的候选引用目标，所选附件合计不超过 256 MiB，最多更新 10,000 处引用。

## 带附件导出

在预览的导出菜单选择 ZIP。编辑器使用当前内容，包括尚未写入磁盘的修改。导出副本中的本地图片、音视频、PDF、常用办公文档等附件指向 `assets/`，重复引用只收录一次，同名文件自动编号。原文档和附件均不改动。

范围限于文档目录、所属工作区或已识别的图片搜索根目录。跳过隐藏路径、越界链接、不支持的文件和缺失目标。不会递归打包其他 Markdown 文档，也不会下载远程文件。最多收录 512 个文件，附件原始数据合计不超过 256 MiB。未收录的引用保留原地址，导出完成时会提示数量。分享前请检查附件及保留的链接。

## English

In Live or Source, open a locally saved Markdown file and press **Alt+/** → **Organize attachments**. Alternatively, select **Settings → Images & attachments → Organize attachments in this document…**. The initial folder follows your image settings. Keep it, type a path relative to the document or an absolute path on the same drive, or click **Browse…**. Missing folders are created on confirmation. Check individual paths under **External files** to include files outside the workspace (or the document folder when no workspace is open). Expand **Missing or over limit** to see which links stay unchanged. After a successful update, the number of changed links appears briefly at the bottom of the editor. If a file fails to copy, the dialog stays open with details.

Choose **Organize** to copy local images, media, PDFs, Office files and other supported attachments referenced by Markdown, HTML or Wiki links. The scan includes unsaved edits. Identical copies are reused and name conflicts get a numeric suffix. Only successful references switch to relative paths. Remote links, other Markdown notes, code samples and missing files stay unchanged. Originals stay in place. Paste settings stay unchanged.

Each operation supports up to 2 million document characters, 512 distinct candidate targets, 256 MiB of selected files and 10,000 references.

Drop images into Live or Source to copy them using the paste folder and naming rules. Shift-drop inserts a file URI only when the source supplies one. Original files stay in place. Review absolute paths before sharing.

**Export ZIP with attachments** uses the current Markdown, including unsaved edits. It collects supported media and documents inside the document folder, workspace or recognized image search roots. Hidden files, paths outside these roots, linked Markdown notes and remote files are excluded. ZIP includes up to 512 attachments and 256 MiB of original attachment data. Skipped links retain their original destinations.

Existing Markdown and HTML images resolve beside the document first. Missing bare relative paths fall back to the nearest `.obsidian` vault root, or the document's owning workspace. A detected vault takes precedence over an outer workspace. Explicit `./`, `../` and absolute paths retain their meaning. Preview, external image opening and HTML/PDF/Word export share this behavior without rewriting links or using the paste-folder setting.

Open **Settings → Images & attachments → Attachment folder**. New profiles start with `./assets/document-name/`. Upgrades retain the previous folder and naming behavior. Paste, drop, replacement and attachment organization share the folder. For cross-drive folders, choose a temporary folder on the document drive when organizing. Choose a folder beside the Markdown file, separate images by the document's file name, or use an advanced path rule with the four variables above. Choose folder opens the native directory picker.

Each selected option expands its path controls directly below its label. The fixed ./ prefix in the first two options starts in the current Markdown directory and cannot be edited. No workspace is needed. Valid changes save automatically, and existing images stay in place. Save untitled documents as local Markdown files before pasting.

Automatic naming uses `image-1.png` in per-document folders and the document name plus a number in shared and custom folders. Other choices are Date and time, Image number, Document name + number and Timestamp in milliseconds. A full-path PNG example reflects the selected rule; actual extensions follow the pasted image format. Numbered names continue after the largest matching image number in the target folder across formats, including after reopening. Concurrent collisions increment without overwriting files. Document renames affect only new images. Chinese paths remain readable, with Markdown syntax characters escaped on insertion. Existing directory settings and images are retained; missing naming settings use the document-name default.

Relative advanced rules use the Markdown directory. Absolute paths are supported, including Windows folders on another drive. Existing files are never overwritten; symbolic links and directory junctions are rejected. An absent/null imageStorage preserves the legacy imageFolder behavior until you edit the new controls. Changes normally use user settings; existing explicit folder/workspace overrides keep their scope.

# GTD-txt for Obsidian

Open your plain-text GTD.txt lists in Obsidian with syntax highlighting. Complete tags as you type, rename a project across your collection and follow links between tasks.

![Public GTD.txt sample actions in Obsidian, including Choose tiles with +kitchen and @home.](assets/obsidian-syntax.webp)

**You need:** Obsidian desktop 1.8.0 or later on Windows, macOS or Linux. Keep your lists together in one folder inside your vault, alongside `contexts.txt` if you use it.

## Install

1. In Obsidian, open **Settings → Community plugins**. Turn on community plugins if Obsidian asks.
2. Select **Browse**, search for **GTD-txt** and select **Install**.
3. Select **Enable**.

If GTD-txt is not in the list yet, install it by hand:

1. Download `GTD.txt-for-Obsidian-….zip` from [Releases](https://github.com/herenowgr/PlainDo-addons/releases) and extract it. The same steps are in `INSTALL.txt` inside the package. You get a folder named `plaindo`.
2. Under **Settings → Community plugins**, select the folder icon next to **Installed plugins** and move the whole `plaindo` folder into the folder that opens.
3. Select the refresh icon next to **Installed plugins** and turn on **GTD-txt**.

## Open your lists

Open the command palette and run one of these commands:

- **GTD-txt: Open Inbox** opens `inbox.txt` in the folder of your active GTD.txt list. If the folder has no Inbox, you get a notice. When no GTD.txt list is active, it opens the only available Inbox or lets you choose when there are several. It never creates files.
- **GTD-txt: Open GTD.txt list** lets you select a list or `contexts.txt` by its path.

You can also right-click the file in Obsidian's file explorer and select **Open as GTD.txt**. The editor saves changes to the original text file.

The editor highlights priorities, project and context tags, due dates, links and record relationships. In `contexts.txt`, it highlights standalone `@context` entries. Other `.txt` files use the standard Obsidian editor.

## Complete, find and rename tags

Type `+` or `@` at the start of a token to complete a project or context. Suggestions come from the current list and other GTD.txt lists in the same folder. The optional sibling `contexts.txt` also supplies saved contexts. Use the arrow keys to select a suggestion and Enter to insert it.

Place the caret on a `+project` or `@context` and run **GTD-txt: Find next occurrence of tag** to move to the next exact match in the current list.

Run **GTD-txt: Rename tag in collection** from a list editor to rename a `+project` or reusable `@context`. The caret can preselect the tag, or you can choose it in the dialog. Enter the new name and review the affected lines before applying it. The rename covers exact occurrences in the sibling GTD.txt lists, including `projects.txt` and `done.txt`. A context rename also updates saved entries in the optional `contexts.txt`. Existing names are reported as conflicts, and reserved energy tags are excluded.

## Follow links

Ctrl-click on Windows and Linux, or Command-click on macOS:

- **An ID in `after:`** selects the prerequisite record in its current list. Each ID in a comma-separated list can be followed individually.
- **A `+project`** selects the matching open record in `projects.txt`.
- **A web address**, either a bare `http://` or `https://` link or a `url:` value, opens in your browser.
- **A relative `file:` path** opens a supported file inside the collection in Obsidian.
- **An absolute `path:`** points to a local file or folder, including one outside the vault. A folder opens in your file manager, and a file opens in its default app.

For both `file:` and `path:` links, executables, scripts and OS shortcuts are shown in the file manager and are never launched by the editor. Files stay where they are and are never copied into the vault. If a file or path is not accessible, Obsidian can show a notice.

Prerequisite and project links are resolved within the current GTD.txt collection and require a unique match. For keyboard navigation, place the caret in the link and run **GTD-txt: Go to prerequisite** or **GTD-txt: Go to project**.

## Check syntax

In `horizons.txt`, the level markers `h:2` through `h:5` have four blue-gray shades for light and dark themes. The file stores only the standard level marker.

The editor underlines invalid record dates, malformed `id:` and `after:` values, and repeated single-value date or ID fields. Run **GTD-txt: Go to next syntax issue** to move to the next one. Hover over the underline, or place the caret on it and run **GTD-txt: Show syntax issue at cursor**, to read the explanation.

## Uninstall

Open **Settings → Community plugins**, find **GTD-txt** and select **Uninstall**. Your lists stay as they are.

## Privacy and file access

- **No network use, account, telemetry or ads.** A web address opens in your browser only when you follow it.
- **Files outside the vault:** when you follow an absolute `path:` link, the plugin checks that the file or folder exists and asks your system to open or show it. This lets a task point to material you keep elsewhere. The plugin does not read or change what is in it.

## Customize colors

Use a CSS snippet to change variables such as `--gtdtxt-project` and `--gtdtxt-due` in the light and dark themes.

## Build from source (optional)

You need Node.js 24. In this directory, run:

```sh
npm ci
npm test
npm run build
```

The build writes `main.js` and `styles.css`. Put them with `manifest.json` in a folder named `plaindo` and continue from step 2 of the installation by hand.

## Source

The source for this repository is prepared from the [`plaindo-obsidian`](https://github.com/herenowgr/PlainDo-addons/tree/main/plaindo-obsidian) folder of PlainDo Add-ons and reviewed before publication. Report problems and suggest changes [there](https://github.com/herenowgr/PlainDo-addons/issues).

## License

[MIT](LICENSE). The license of the bundled [PlainDo Core](https://github.com/herenowgr/PlainDo-core) is at the top of `main.js`.
